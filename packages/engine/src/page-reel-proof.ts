// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Schema as S } from "effect";
import { pageReelConfirmed, pageReelPublished, pageReelTime } from "../gen/engine.ts";
import { parse, requireThat } from "./ledger.ts";
import type { PageReelReview } from "./page-reel-input.ts";
import { pageReelPlays } from "./page-reel-store.ts";
import { numberId } from "./social-network.ts";
import { captionDigest } from "./social-reels.ts";

const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const time = S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|\+00:?00)$/));
const complete = S.Struct({status:S.Literal("complete")});
const video = S.Struct({
  id:numberId, from:S.Struct({id:numberId,name:S.optionalKey(S.String)}), created_time:time,
  status:S.Struct({
    video_status:S.NonEmptyString,
    uploading_phase:S.optionalKey(S.Struct({...complete.fields,bytes_transferred:S.optionalKey(S.Int)})),
    processing_phase:S.optionalKey(complete),
    publishing_phase:S.optionalKey(S.Struct({status:S.NonEmptyString,publish_status:S.optionalKey(S.NonEmptyString)})),
  }),
  description:S.optionalKey(S.String), rehearsal_description_sha256:S.optionalKey(digest),
  rehearsal_video_sha256:S.optionalKey(digest),
});
const name = "blue_reels_play_count";
const insights = S.Struct({
  data:S.Tuple([S.Struct({
    id:S.NonEmptyString, name:S.Literal(name), period:S.Literal("lifetime"),
    title:S.optionalKey(S.String), description:S.optionalKey(S.String),
    values:S.Tuple([S.Struct({value:pageReelPlays})]),
  })]),
});

export function pageReelMetrics(plays:number|null) {
  return {metric:name, period:"lifetime", excludesReplays:true, available:plays !== null, plays} as const;
}
export type PageReelMetrics = ReturnType<typeof pageReelMetrics>;

export class PageReelConflict extends Error {}

type Read = <T>(schema:S.Decoder<T>, path:string) => Promise<T>;
export async function verifyPageReel(
  read:Read, review:PageReelReview, videoId:string, submittedAt:number, size:number, local:boolean,
  acknowledged:boolean, matched:(createdAt:number)=>void,
) {
  const id = parse(numberId,videoId);
  const item = await read(video,id+"?fields=status,created_time,from,id,description");
  const created = Date.parse(item.created_time);
  const within = Number.isSafeInteger(created) && new Date(created).toISOString().slice(0,19) === item.created_time.slice(0,19) &&
    pageReelTime(submittedAt,created,Date.now());
  const exactCopy = item.description !== undefined ?
    item.description === review.caption && item.rehearsal_description_sha256 === undefined :
    local && item.rehearsal_description_sha256 === captionDigest(review.caption);
  const {video_status,publishing_phase,uploading_phase} = item.status;
  const exact = within && exactCopy && item.id === id && item.from.id === review.pageId &&
    (local ? item.rehearsal_video_sha256 === review.assetHash : item.rehearsal_video_sha256 === undefined) &&
    (uploading_phase?.bytes_transferred === undefined || uploading_phase.bytes_transferred === size);
  if (!exact || video_status === "error" || publishing_phase?.status === "error") {
    throw new PageReelConflict("Review the original Page Reel, owner, media, caption and timestamp.");
  }
  const published = pageReelPublished(video_status,publishing_phase?.status ?? "",publishing_phase?.publish_status ?? "");
  requireThat(published,"Waiting for explicit Page Reel publication");
  matched(created);
  requireThat(acknowledged,"Missing publish acknowledgement");
  const {data:[row]} = await read(insights,id+"/video_insights?metric="+name);
  const bound = row.id === id+"/video_insights/"+name+"/lifetime";
  if (!pageReelConfirmed(acknowledged,exact,published,bound)) throw new PageReelConflict("Review the Reel insight identity.");
  return row.values[0].value;
}
