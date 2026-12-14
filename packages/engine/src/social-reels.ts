// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { graph, nodeId, numberId, sameId, SocialChallenge, SocialFailure, type SocialClient } from "./social-network.ts";

export const instagramContainer = S.Struct({
  id: numberId, rehearsal_media_id:S.optionalKey(numberId), status_code: S.Literals(["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED"]),
});
export const reelAck = S.Struct({
  id: numberId, config_issue: S.optionalKey(S.Literals(["CAPTION_NOT_ATTACHED", "USER_TAGGING_FAILURE"])),
  caption_add_on_attachment_status: S.optionalKey(S.Literals(["POLL_CREATION_FAILURE", "PROMPT_CREATION_FAILURE"])),
});
export const captionDigest = (caption: string) => createHash("sha256").update(caption).digest("hex");
const review = S.Struct({
  caption: S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(2200)),
  submittedAt: S.Int.check(S.isGreaterThan(0), S.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
});
export type ReelReview = typeof review.Type;
const identity = {
  id: numberId, owner: nodeId, media_type: S.Literal("VIDEO"), media_product_type: S.Literal("REELS"),
  is_shared_to_feed: S.Literal(false),
  timestamp: S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]00:?00)$/)),
};
const reel = S.Struct({ ...identity, caption: S.NonEmptyString });
const replay = S.Struct({ ...identity, rehearsal_caption_sha256: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)) });
const address = /^container:([1-9]\d{0,29})(?::media:([1-9]\d{0,29}))?$/;

export class InstagramHold extends SocialFailure {
  constructor(message:string) { super("takeover",message); }
}

export async function inspectContainer(client:SocialClient, id:string, mediaId?:string, attempted?:boolean) {
  const current = await client.request(instagramContainer,graph+id+"?fields=status_code").catch(error => {
    if (error instanceof SocialChallenge) throw error;
    return undefined;
  });
  const stage = attempted === false ? "No publication attempted by this action." :
    attempted ? "Publication was attempted. Do not resubmit." : "Inspect the original account. Do not resubmit.";
  if (!current || current.id !== id) throw new InstagramHold("Instagram container status unavailable. "+stage);
  if (current.status_code === "PUBLISHED") {
    if (mediaId) {
      if (current.rehearsal_media_id) sameId(mediaId,current.rehearsal_media_id);
      return;
    }
    throw new InstagramHold("The Instagram container is published. Recover the exact published media ID from the owner account. For a missing Reel ID, run social-metrics with postId, fingerprint and reviewer. Do not resubmit.");
  }
  if (current.status_code === "IN_PROGRESS") throw new InstagramHold("Instagram is still processing the container. Recheck later. "+stage);
  if (current.status_code === "FINISHED") throw new InstagramHold("Instagram finished processing without confirming publication. "+stage);
  throw new InstagramHold("Instagram processing failed or expired. Inspect the original container. "+stage);
}

export function readReelReceipt(receipt: string, expected: ReelReview) {
  const checked = S.decodeUnknownSync(review, { onExcessProperty: "error" })(expected);
  const pair = address.exec(receipt);
  if (pair && pair[1] === pair[2]) throw new Error("Container ID cannot identify published media");
  const mediaId = pair ? pair[2] : S.decodeUnknownSync(numberId)(receipt);
  return { ...checked, containerId: pair?.[1], mediaId };
}

export async function auditReel(client: SocialClient, owner: string, lookup: ReturnType<typeof readReelReceipt>, local?: string, attempted?:boolean) {
  const { containerId, mediaId, caption, submittedAt } = lookup;
  if (containerId) await inspectContainer(client,containerId,mediaId,attempted);
  if (!mediaId || mediaId === owner) throw new Error("Missing a distinct Instagram media ID");
  const fields = "id,owner,media_type,media_product_type,is_shared_to_feed,caption,timestamp";
  const path = graph + mediaId + "?fields=" + fields;
  const post = local ? await client.request(S.Union([reel, replay]), path) : await client.request(reel, path);
  sameId(mediaId, post.id);
  sameId(owner, post.owner.id);
  const time = Date.parse(post.timestamp);
  const matches = "caption" in post ? caption === post.caption : captionDigest(caption) === post.rehearsal_caption_sha256;
  if (!matches || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== post.timestamp.slice(0, 19)
    || time < submittedAt - 60_000 || time > Math.min(Date.now() + 60_000, submittedAt + 86_400_000)) {
    throw new SocialFailure("takeover", "Reel caption or publication timestamp differs from the reviewed submission.");
  }
  return mediaId;
}
