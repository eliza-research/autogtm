// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Effect, Schema as S } from "effect";
import { xVideoReady } from "../gen/engine.ts";
import { SocialWriteStopped } from "./social-flight.ts";
import { readMetrics } from "./social-input.ts";
import { connect, rehearsal, sameId, SocialChallenge, SocialFailure, type SocialClient } from "./social-network.ts";
import { inspectXPost, parseXReceipt, verifyXPost, xId, xKey, xReceipt, xReview, xVideoOwner } from "./social-x-proof.ts";
import type { SocialOutcome, SocialTransport } from "./social-types.ts";

const expiry = S.Int.check(S.isBetween({minimum:1, maximum:Number.MAX_SAFE_INTEGER}));
const upload = S.Struct({data:S.Struct({id:xId, media_key:xKey, expires_after_secs:expiry})});
const append = S.Struct({data:S.Struct({expires_at:expiry})});
const processing = S.Struct({
  state:S.Literals(["pending","in_progress","succeeded","failed"]),
  check_after_secs:S.optionalKey(S.Int.check(S.isBetween({minimum:0,maximum:86400}))),
});
const finalized = S.Struct({data:S.Struct({
  ...upload.fields.data.fields, size:expiry, processing_info:S.optionalKey(processing),
})});
const created = S.Struct({data:S.Struct({id:xId})});
const root = "/2/media/upload";
const segment = 1024 * 1024;
const manual = "No post creation attempted. Check the signed-in X account and timeline. Clear any workspace, product or account stop. Verify the original file digest, caption, rights and current approval before the owner handles it manually at https://x.com/compose/post. Use social-metrics with the post ID, fingerprint and reviewer. To attest to a separate manual re-upload, provide the approved assetHash. Otherwise reconcile cancellation.";
const uncertain = "X post creation may have succeeded. Inspect the exact account timeline and attachment. Verify the post ID with social-metrics. Never submit again to recover a receipt.";
const pending = "X video processing is pending. Wait for the provider interval and check status again. Do not resubmit automatically. If it remains pending, " +
  "let the owner inspect the upload. " + manual;
const reviewPost = "Verify the returned X post ID, author, caption and video using read-only tracking. Do not submit again.";
export class XVideoHold extends Error {}

type Video = { accountId:string; text:string; assetHash:string; bytes:Buffer; original:true };
type Progress = typeof finalized.Type.data;
async function status(client:SocialClient, key:string) {
  const id = key.slice(3);
  const { data } = await client.request(finalized,root + "?command=STATUS&media_id=" + id);
  sameId(id,data.id);
  sameId(key,data.media_key);
  return data;
}

function readiness(info:Progress, id:string, key:string, size:number, first:boolean) {
  const matches = info.id === id && info.media_key === key && info.size === size;
  if (!matches || (!first && !info.processing_info)) throw new Error("Mismatched X media status");
  return {matches,state:info.processing_info?.state ?? "succeeded"};
}

export async function postXVideo(client:SocialClient, input:Video, local?:string):Promise<SocialOutcome> {
  const {accountId,bytes,text,assetHash} = input;
  if (!await xVideoOwner(client,accountId)) {
    throw new SocialFailure("takeover","Verify the reviewed, public X account.");
  }
  const review = {text,assetHash,submittedAt:Date.now()};
  let receipt:string|undefined;
  let previous:string|undefined;
  let attempted = false;
  try {
    const {data} = await client.request(upload,root + "/initialize", {
      media_type:"video/mp4", media_category:"tweet_video", total_bytes:bytes.length,
    });
    const {id,media_key:key} = data;
    sameId("13_" + id,key);
    receipt = xReceipt("partial",accountId,review,key);
    client.checkpoint(receipt,"upload");
    const deadline = review.submittedAt + Math.min(20_000,data.expires_after_secs*1000);
    for (let offset=0; offset<bytes.length; offset+=segment) {
      if (Date.now() >= deadline) throw new Error("Upload window closed");
      await client.request(append,root + "/" + id + "/append",{
        segment_index:offset/segment, media:bytes.subarray(offset,offset+segment).toString("base64"),
      });
    }
    previous = receipt;
    receipt = xReceipt("processing",accountId,review,key);
    let info = (await client.finalizeX(finalized,id)).data;
    let ready = readiness(info,id,key,bytes.length,true);
    client.checkpoint(receipt,"upload");
    for (let polls=0; ready.state === "pending" || ready.state === "in_progress"; polls++) {
      const seconds = Math.max(local ? 0 : 1,info.processing_info?.check_after_secs ?? 5);
      const after = Date.now() + seconds*1000;
      receipt = xReceipt("processing",accountId,review,key,undefined,after);
      client.checkpoint(receipt,"upload");
      if (polls >= 3 || after >= deadline) return {state:"takeover",receipt,text:pending};
      if (seconds) await Effect.runPromise(Effect.sleep(seconds*1000));
      info = await status(client,key);
      ready = readiness(info,id,key,bytes.length,false);
    }
    if (ready.state === "failed") return {state:"takeover",receipt,text:"Processing failed. " + manual};
    const current = await xVideoOwner(client,accountId);
    if (!current) client.challenge();
    if (!xVideoReady(ready.state === "succeeded",ready.matches,current,attempted) || Date.now() >= deadline ||
      (!local && process.env.AUTOGTM_SOCIAL_X_VIDEO !== "publish")) {
      return {state:"takeover",receipt,text:"Verify X access, account and upload freshness. " + manual};
    }
    previous = receipt;
    receipt = xReceipt("uncertain",accountId,review,key);
    client.checkpoint(receipt,"publishing");
    attempted = true;
    const result = await client.request(created,"/2/tweets",{text,media:{media_ids:[id]}});
    const postId = result.data.id;
    if (postId === id || postId === accountId) throw new Error("Invalid post identity");
    receipt = xReceipt("check",accountId,review,key,postId);
    client.checkpoint(receipt,"candidate");
    await verifyXPost(client,accountId,postId,key,review,local);
    return {state:"confirmed", receipt:xReceipt("verified",accountId,review,key,postId),text:"Verified X post and attached video."};
  } catch (error) {
    if (error instanceof SocialWriteStopped) {
      const held = previous ?? receipt;
      return {state:"uncertain",text:error.message,...(held ? {receipt:held} : {})};
    }
    const text = attempted ? (receipt?.startsWith("upload:x:check:") ? reviewPost : uncertain) : manual;
    return {state:"uncertain",text,...(receipt ? {receipt} : {})};
  }
}

export async function xVideoPublication(input:unknown, transport:SocialTransport|undefined, expected:unknown) {
  const local = rehearsal(transport);
  const {channel,accountId,receipt} = readMetrics(input,local);
  if (channel !== "x") throw new Error("Expected an X video account");
  const review = S.decodeUnknownSync(xReview,{onExcessProperty:"error"})(expected);
  const item = parseXReceipt(receipt,accountId,review);
  if (item.phase === "partial") throw new XVideoHold("Incomplete X upload. " + manual);
  if (item.phase === "processing" && item.after > Date.now()) throw new XVideoHold(pending);
  const client = connect(channel,local);
  const current = await xVideoOwner(client,accountId).catch(error => {
    if (error instanceof SocialChallenge) throw error;
    return false;
  });
  if (!current) throw new XVideoHold("Verify the reviewed public X account. Do not resubmit.");
  if (!item.postId) {
    try {
      const info = await status(client,item.key);
      if (item.phase === "uncertain") throw new XVideoHold(uncertain);
      const state = info.processing_info?.state;
      if (state === "in_progress" || state === "pending") throw new XVideoHold(pending);
      throw new XVideoHold((state === "succeeded" ? "X video processed. " : "Processing not verified. ") + manual);
    } catch (error) {
      if (error instanceof XVideoHold || error instanceof SocialChallenge) throw error;
      throw new XVideoHold(item.phase === "uncertain" ? uncertain : "Status unavailable. " + manual);
    }
  }
  try {
    const result = await verifyXPost(client,accountId,item.postId,item.key,review,local);
    return {receipt:xReceipt("verified",accountId,review,item.key,item.postId),result};
  } catch (error) {
    if (error instanceof SocialChallenge) throw error;
    throw new XVideoHold(reviewPost);
  }
}

export async function recoverXVideo(
  input:unknown, transport:SocialTransport|undefined, expected:unknown, supplied:string,
  attested?:string, legacy?:string,
) {
  const local = rehearsal(transport);
  const {channel,accountId,receipt} = readMetrics(input,local);
  if (channel !== "x") throw new Error("Expected an X video");
  const postId = S.decodeUnknownSync(xId)(supplied);
  const review = S.decodeUnknownSync(xReview,{onExcessProperty:"error"})(expected);
  if (legacy) sameId(postId,legacy);
  if (attested !== undefined) sameId(review.assetHash,attested);
  const item = legacy === receipt ? undefined : parseXReceipt(receipt,accountId,review);
  if (item?.postId) sameId(item.postId,postId);
  const canAttest = !!attested && (!item || item.phase === "processing" || item.phase === "partial");
  if (!item && !canAttest) throw new XVideoHold("Verify the original file and attest to its approved assetHash.");
  const client = connect(channel,local);
  if (!await xVideoOwner(client,accountId)) throw new XVideoHold("Verify the original public X account.");
  try {
    const {key,result} = await inspectXPost(client,accountId,postId,canAttest ? undefined : item?.key,review,local);
    return {receipt:xReceipt("verified",accountId,review,key,postId),result,attested:key !== item?.key};
  } catch (error) {
    if (error instanceof SocialChallenge) throw error;
    throw new XVideoHold("The supplied X post did not match the original author, video, time and caption. Do not resubmit.");
  }
}
