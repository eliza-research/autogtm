// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { numberId, sameId, single, type SocialClient } from "./social-network.ts";
import type { SocialMetrics } from "./social-types.ts";

export const xId = S.String.check(S.isPattern(/^[1-9]\d{0,18}$/));
export const xKey = S.String.check(S.isPattern(/^13_[1-9]\d{0,18}$/));
const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const time = S.Int.check(S.isBetween({minimum:1, maximum:Number.MAX_SAFE_INTEGER}));
export const xReview = S.Struct({
  text: S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(280)), assetHash: hash, submittedAt: time,
});
type Review = typeof xReview.Type;
type Stage = "partial" | "processing" | "uncertain" | "check" | "verified";
const count = S.optionalKey(S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })));
const owner = S.Struct({data:S.Struct({id:numberId, protected:S.Boolean})});
const entity = S.Struct({url:S.String, media_key:S.optionalKey(xKey)});
const post = S.Struct({
  data: S.Struct({
    id: xId, author_id: numberId, text: S.optionalKey(S.String), rehearsal_text_sha256: S.optionalKey(hash),
    created_at: S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/)),
    attachments: S.Struct({media_keys:S.Array(xKey)}),
    entities: S.optionalKey(S.Struct({urls:S.optionalKey(S.Array(entity))})),
    public_metrics: S.optionalKey(S.Struct({like_count:count, reply_count:count, retweet_count:count})),
  }),
  includes: S.Struct({media:S.Array(S.Struct({
    media_key:xKey, type:S.Literal("video"), rehearsal_video_sha256:S.optionalKey(hash),
    public_metrics:S.optionalKey(S.Struct({view_count:count})),
  }))}),
});
export const xDigest = (text:string) => createHash("sha256").update(text).digest("hex");

export function xReceipt(stage:Stage, account:string, review:Review, key:string, postId?:string, after = 0) {
  const head = stage === "verified" ? "xvideo:" + postId : "upload:x:" + stage + ":" + (postId ?? String(after));
  return head + ":" + key + ":" + xDigest(JSON.stringify([head,account,review.assetHash,review.text,key]));
}

export function parseXReceipt(raw:string, account:string, review:Review) {
  const published = /^(xvideo|upload:x:check):([1-9]\d{0,18}):(13_[1-9]\d{0,18}):[a-f0-9]{64}$/.exec(raw);
  if (published) {
    const [,kind,id,key] = published;
    if (key === "13_" + id || account === id) throw new Error("Invalid X post identity");
    sameId(xReceipt(kind === "xvideo" ? "verified" : "check",account,review,key,id),raw);
    return { key, postId:id };
  }
  const media = /^upload:x:(partial|processing|uncertain):(\d{1,16}):(13_[1-9]\d{0,18}):[a-f0-9]{64}$/.exec(raw);
  if (!media) throw new Error("Expected the reviewed X video receipt");
  const [,stage,after,key] = media;
  const phase = S.decodeUnknownSync(S.Literals(["partial","processing","uncertain"]))(stage);
  sameId(xReceipt(phase,account,review,key,undefined,Number(after)),raw);
  return { key, phase, after:Number(after) };
}

export async function xVideoOwner(client:SocialClient, account:string) {
  const {data} = await client.request(owner, "/2/users/me?user.fields=protected");
  return data.id === account && !data.protected;
}

function exactCaption(data:typeof post.Type.data, approved:string, key:string, local?:string) {
  const urls = data.entities?.urls ?? [];
  if (data.text === undefined) return !!local && data.rehearsal_text_sha256 === xDigest(approved) && !urls.length;
  if (data.text === approved) return !urls.length;
  const [link] = urls;
  return urls.length === 1 && link.media_key === key && /^https:\/\/t\.co\/[a-z0-9]{1,32}$/i.test(link.url) &&
    [approved + " " + link.url, approved + "\n" + link.url].includes(data.text);
}

export async function inspectXPost(
  client:SocialClient, account:string, id:string, expectedKey:string|undefined, review:Review, local?:string,
) {
  const path = "/2/tweets/" + S.decodeUnknownSync(xId)(id) + "?tweet.fields=attachments,author_id,created_at,entities,public_metrics" +
    "&expansions=attachments.media_keys&media.fields=media_key,type,public_metrics";
  const {data,includes} = await client.request(post,path);
  sameId(id,data.id);
  sameId(account,data.author_id);
  const key = single(data.attachments.media_keys);
  if (key === "13_" + id || id === account) throw new Error("Invalid X post identity");
  if (expectedKey) sameId(expectedKey,key);
  const video = single(includes.media);
  sameId(key,video.media_key);
  if (local && video.rehearsal_video_sha256) sameId(review.assetHash,video.rehearsal_video_sha256);
  const created = Date.parse(data.created_at);
  if (!Number.isFinite(created) || new Date(created).toISOString().slice(0,19) !== data.created_at.slice(0,19) ||
    created < review.submittedAt - 60_000 || created > Math.min(Date.now()+60_000, review.submittedAt+86_400_000) ||
    !exactCaption(data,review.text,key,local)) throw new Error("Unverified X caption or publication time");
  const result:SocialMetrics = {
    views:video.public_metrics?.view_count ?? null, likes:data.public_metrics?.like_count ?? null,
    comments:data.public_metrics?.reply_count ?? null, shares:data.public_metrics?.retweet_count ?? null,
  };
  return {key,result};
}

export async function verifyXPost(
  client:SocialClient, account:string, id:string, key:string, review:Review, local?:string,
):Promise<SocialMetrics> {
  return (await inspectXPost(client,account,id,key,review,local)).result;
}
