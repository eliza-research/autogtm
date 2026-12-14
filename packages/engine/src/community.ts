// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
import { Schema as S } from "effect";
import { pageLimit, readPull, readReceipt, readReply, reserveReply } from "./community-input.ts";
import { readCommunityPage } from "./community-read.ts";
import type {
  CommunityPage, CommunityPullInput, CommunityReplyInput, CommunityReserve, CommunityTransport,
} from "./community-types.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { connect, graph, SocialFailure } from "./social-network.ts";
import { SocialFlight } from "./social-flight.ts";
import type { SocialOutcome } from "./social-types.ts";

export { startCommunityEmulator, type CommunitySeed } from "./community-emulator.ts";
export { communityReplyFingerprint } from "./community-input.ts";
export type {
  CommunityClaim, CommunityComment, CommunityPage, CommunityPost, CommunityPullInput, CommunityReplyInput,
  CommunityReservation, CommunityReserve, CommunityTransport,
} from "./community-types.ts";

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export async function pullCommunity(input: CommunityPullInput, transport: CommunityTransport): Promise<CommunityPage> {
  try {
    const { post, limit, seen, local } = readPull(input, transport);
    const page = await readCommunityPage(connect(post.channel, local), post, limit);
    return { comments: page.comments.filter(row => !seen.has(row.digest)), hasMore: page.hasMore };
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new SocialFailure("rejected", "Could not verify comments for this account and confirmed post.");
  }
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
export async function replyCommunity(
  input: CommunityReplyInput, reserve: CommunityReserve, transport: CommunityTransport, observe?: (page: CommunityPage) => void,
  flight?:SocialFlight,
): Promise<SocialOutcome> {
  let attempted = false;
  try {
    const { data, local, digest: reviewed } = readReply(input, transport);
    const { post, key, digest, authorId, commentId } = data.comment;
    SocialFlight.require(local,flight);
    const client = connect(post.channel, local, flight);
    const page = await readCommunityPage(client, post, pageLimit);
    observe?.(structuredClone(page));
    const current = page.comments.find(row => row.key === key);
    requireThat(current?.canReply && !current.suppressed && fingerprint(current) === fingerprint(data.comment),
      "Comment no longer matches the review.");
    reserveReply(reserve, { ...post, key, digest, authorId, commentId, fingerprint: reviewed });
    attempted = true;
    const response = post.channel === "instagram"
      ? await client.request(S.Unknown, graph + commentId + "/replies", { message: data.text })
      : await client.request(S.Unknown, "/youtube/v3/comments?part=snippet", {
        snippet: { parentId: commentId, textOriginal: data.text },
      });
    const receipt = readReceipt(data, response);
    return { state: "confirmed", receipt, text: "Provider acknowledged the public reply." };
  } catch (error) {
    if (error instanceof SocialFailure) return { state: error.state, text: error.message };
    if (!attempted) return { state: "rejected", text: "Invalid, changed or unavailable comment. No reply sent." };
    return { state: "uncertain", text: "Missing a reliable reply receipt. Reconcile before any further action." };
  }
}
