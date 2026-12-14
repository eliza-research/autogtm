// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { SocialFlight } from "./social-flight.ts";
import { Schema as S } from "effect";
import { pagePostId, postUri, readPublish } from "./social-input.ts";
import {
  connect, graph, nodeId, numberId, ok, rehearsal, sameId, SocialChallenge, SocialFailure, tiktokId, verifyAccount,
  type SocialClient,
} from "./social-network.ts";
import type { SocialOutcome, SocialTransport } from "./social-types.ts";
import { auditReel, instagramContainer, readReelReceipt, reelAck } from "./social-reels.ts";
import { postXVideo } from "./social-xvideo.ts";

export { startSocialEmulator } from "./social-emulator.ts";
export { reelExample, socialExamples, xVideoExample } from "./social-input.ts";
export { socialMetrics } from "./social-metrics.ts";
export { xVideoPublication } from "./social-xvideo.ts";
export type {
  SocialAccount, SocialChannel, SocialExamples, SocialMetrics, SocialMetricsInput, SocialOutcome,
  SocialPublishInput, SocialTransport,
} from "./social-types.ts";

const confirmed = (receipt: string): SocialOutcome => ({
  state: "confirmed", receipt, text: "Provider confirmed the published post.",
});

const inbox = S.Struct({
  data: S.Struct({ publish_id: tiktokId, upload_url: S.NonEmptyString }), error: ok,
});
const status = S.Struct({ id: numberId, account: nodeId, visibility: S.Literal("public") });
const record = S.Struct({ uri: S.NonEmptyString, cid: S.String.check(S.isPattern(/^b[a-z2-7]{20,100}$/)) });
type Submission = ReturnType<typeof readPublish>;

async function submit(client: SocialClient, data: Submission, pending: { receipt?: string }): Promise<SocialOutcome> {
  const { accountId } = data;
  const { request } = client;
  switch (data.channel) {
    case "x": {
      const post = await request(S.Struct({ data: nodeId }), "/2/tweets", { text: data.text });
      return confirmed(post.data.id);
    }
    case "facebook": {
      const post = await request(S.Struct({ id: S.NonEmptyString }), graph + accountId + "/feed", {
        message: data.text, published: true,
      });
      return confirmed(pagePostId(post.id, accountId));
    }
    case "instagram": {
      const submittedAt = Date.now();
      const media = "videoUrl" in data
        ? { media_type: "REELS", video_url: data.videoUrl, caption: data.text, share_to_feed: false }
        : { image_url: data.imageUrl, caption: data.text };
      const draft = await request(nodeId, graph + accountId + "/media", media);
      if (draft.id === accountId) throw new Error("Invalid container identity");
      pending.receipt = "container:" + draft.id;
      client.checkpoint(pending.receipt,"upload");
      const check = await request(instagramContainer, graph + draft.id + "?fields=status_code").catch(error => {
        if (error instanceof SocialChallenge) throw error;
        return undefined;
      });
      if (check?.id !== draft.id) return {state:"uncertain",...pending,
        text:"Instagram container status unavailable. No publication attempted. Check the container before any new action."};
      if (check.status_code === "ERROR" || check.status_code === "EXPIRED") {
        return { state: "rejected", ...pending, text: "Instagram media processing failed or expired." };
      }
      if (check.status_code !== "FINISHED") {
        const detail = check.status_code === "PUBLISHED" ? "Instagram reports a published container. Identify its media ID." :
          "Instagram is still processing this container. Recheck status later.";
        return { state:"takeover", ...pending, text:detail+" No publication attempted by this action." };
      }
      client.checkpoint(pending.receipt,"publishing");
      const result = await request(S.Unknown, graph + accountId + "/media_publish", { creation_id: draft.id });
      const post = "videoUrl" in data ? S.decodeUnknownSync(reelAck, { onExcessProperty: "error" })(result)
        : S.decodeUnknownSync(nodeId)(result);
      if (post.id === draft.id || post.id === accountId) throw new Error("Not a distinct media ID");
      pending.receipt += ":media:" + post.id;
      client.checkpoint(pending.receipt,"candidate");
      if ("videoUrl" in data) {
        if ("config_issue" in post || "caption_add_on_attachment_status" in post) {
          return { state: "uncertain", ...pending, text: "Instagram reported a partial publication. Review the returned media ID." };
        }
        try {
          await auditReel(client, accountId, readReelReceipt(post.id, { caption: data.text, submittedAt }));
        } catch {
          return { state: "uncertain", ...pending, text: "Unverified Reel. Recheck the returned media ID before reconciliation." };
        }
      }
      return confirmed(post.id);
    }
    case "mastodon": {
      const post = await request(status, "/api/v1/statuses", { status: data.text, visibility: "public" });
      sameId(accountId, post.account.id);
      return confirmed(post.id);
    }
    case "bluesky": {
      const collection = "app.bsky.feed.post";
      const post = await request(record, "/xrpc/com.atproto.repo.createRecord", {
        repo: accountId, collection, record: { $type: collection, text: data.text, createdAt: new Date().toISOString() },
      });
      return confirmed(postUri(post.uri, accountId));
    }
    case "tiktok": {
      const size = data.bytes.length;
      const init = await request(inbox, "/v2/post/publish/inbox/video/init/", {
        source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 },
      });
      pending.receipt = "inbox:" + init.data.publish_id;
      await client.uploadTikTok(init.data.upload_url, data.bytes);
      return { state: "takeover", ...pending, text: "Upload accepted. Open the TikTok inbox notification to review, edit and publish." };
    }
    case "youtube": {
      const uploaded = await client.uploadYouTube({
        snippet: { title: data.title, description: data.text },
        status: {
          privacyStatus: data.privacyStatus, selfDeclaredMadeForKids: data.madeForKids,
          containsSyntheticMedia: data.containsSyntheticMedia,
        },
      }, data.bytes);
      sameId(accountId, uploaded.snippet.channelId);
      pending.receipt = "upload:" + uploaded.id;
      if (["failed", "rejected", "deleted"].includes(uploaded.status.uploadStatus)) {
        return { state: "rejected", ...pending, text: "YouTube did not process the upload." };
      }
      if (uploaded.status.uploadStatus !== "processed" || uploaded.status.privacyStatus === "private" ||
        uploaded.status.privacyStatus !== data.privacyStatus) {
        return { state: "takeover", ...pending, text: "Check processing and visibility in YouTube Studio before recording publication." };
      }
      return confirmed(uploaded.id);
    }
  }
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
export async function publishSocial(input: unknown, transport?: SocialTransport, flight?:SocialFlight): Promise<SocialOutcome> {
  const pending: { receipt?: string } = {};
  let attempted = false;
  try {
    const local = rehearsal(transport);
    const data = readPublish(input, local);
    SocialFlight.require(local,flight);
    const client = connect(data.channel, local, flight);
    if (data.channel === "x" && "bytes" in data) return await postXVideo(client, data, local);
    await verifyAccount(client, data);
    attempted = true;
    return await submit(client, data, pending);
  } catch (error) {
    if (error instanceof SocialFailure) return { state: error.state, text: error.message, ...pending };
    if (!attempted) return { state: "rejected", text: "Invalid social request or account verification failed before submission." };
    if (pending.receipt?.startsWith("container:")) return {state:"uncertain",...pending,
      text:"Instagram publication may have succeeded. Check the container and exact media ID. Do not resubmit."};
    return { state: "uncertain", text: "No reliable acknowledgement. Reconcile with the provider before any new submission.", ...pending };
  }
}
