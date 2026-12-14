// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Produce and track marketing videos"
import { pageReelReview, previewPageReel, readPageReel } from "./page-reel-input.ts";
import { isPageReel } from "./page-reel-store.ts";
import { Schema as S } from "effect";
import { releaseReady } from "../gen/engine.ts";
import { checkAsset } from "./assets.ts";
import { active } from "./authority.ts";
import { submission, syncSocial } from "./delivery.ts";
import { previewAction, propose } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { validatePublication } from "./organic.ts";
import { amount, id, label, text } from "./records.ts";
import { pendingPublication } from "./social-recovery.ts";
import { InstagramHold } from "./social-reels.ts";
import { XVideoHold } from "./social-xvideo.ts";

const destination = { id, accountId:id, body:text, dueAt:S.optionalKey(amount) };
const post = S.Union([
  S.Struct({ ...destination, channel:S.Literal("youtube"), subject:label, madeForKids:S.Boolean,
    privacy:S.Literals(["private","unlisted","public"]), synthetic:S.Boolean }),
  S.Struct({ ...destination, channel:S.Literal("instagram"), videoUrl:label }),
  S.Struct({ ...destination, channel:S.Literal("tiktok") }),
  S.Struct({ ...destination, channel:S.Literals(["x","facebook"]), original:S.optionalKey(S.Literal(true)) }),
  S.Struct({ ...destination, channel:S.Literals(["threads","linkedin","mastodon","bluesky"]) }),
]);
const release = S.Struct({
  asset:id, path:label, campaign:id, source:text, rights:text, review:text,
  posts:S.Array(post).check(S.isBetweenLength(1,9)), preview:S.optionalKey(id),
});
const track = S.Struct({ items:S.Array(S.Struct({id,fingerprint:id})).check(S.isBetweenLength(1,25)) });
const video = (item:typeof post.Type) => ["youtube","instagram","tiktok"].includes(item.channel) ||
  ((item.channel === "x" || item.channel === "facebook") && item.original === true);

export function releasePlan(w: Workspace, productId:string, input:unknown) {
  const { asset, path, posts, preview:expected, ...common } = parse(release,input);
  return w.store.transaction(() => {
    const tables = w.tables(productId);
    const at = w.now();
    requireThat(active(tables,productId), "Workspace or product paused");
    requireThat(new Set(posts.map(item => item.id)).size === posts.length, "Duplicate action ID");
    const packets = posts.map(item => {
      const target = item.channel === "youtube" ? item.privacy : item.channel === "tiktok" ? "creator-inbox" : "public";
      const account = tables.accounts.get(item.accountId);
      requireThat(!account.suspended && !account.takeover && account.risk <= 24 && account.warmupDay > 0, "Review publisher health");
      const media = video(item);
      const draft = {...common, ...item, kind:"post", provider:true, target, ...(media ? {asset} : {})};
      const reel = media && item.channel === "facebook";
      const row = reel ? previewPageReel(tables,productId,draft,at,w.simulated) : previewAction(tables,productId,draft,at,w.simulated);
      checkAsset(tables,row.packet);
      if (reel) readPageReel(path,pageReelReview(tables,productId,row,w.simulated),w.simulated);
      else validatePublication(item.channel, submission(row,account.providerId,media ? path : undefined), w.simulated);
      return { draft, channel:item.channel, packet:row.packet, fingerprint:row.fingerprint, id:item.id,
        route:item.channel === "tiktok" ? "creator-inbox" : item.channel === "linkedin" ? "member-share" : "publisher" };
    });
    const preview = fingerprint({productId,simulated:w.simulated,packets});
    const captions = new Set(posts.map(item => item.body.normalize("NFKC").replaceAll(/\s+/gu," ").toLowerCase()));
    requireThat(releaseReady(posts.length,new Set(posts.map(item => item.channel)).size,captions.size,
      posts.filter(video).length,true,expected === undefined || expected === preview),
      "Use one post per channel, distinct copy, at least one video and the current preview");
    if (expected) {
      for (const row of packets) {
        const created = propose(tables,productId,row.draft,at,w.simulated);
        requireThat(created.fingerprint === row.fingerprint, "Release changed during drafting");
      }
    }
    return {
      productId,simulated:w.simulated,preview,created:expected ? packets.length : 0,
      posts:packets.map(({id,channel,packet,route,fingerprint}) => ({id,channel,route,packet,fingerprint})),
    };
  });
}

export async function trackPosts(w:Workspace, productId:string, input:unknown) {
  const {items} = parse(track,input);
  const tables = w.tables(productId);
  requireThat(new Set(items.map(item => item.id)).size === items.length, "Select each post once");
  for (const item of items) {
    const row = tables.actions.get(item.id);
    requireThat(row.fingerprint === item.fingerprint && row.packet.provider && !row.erased && row.packet.kind === "post" &&
      (row.state.phase === "Confirmed" || pendingPublication(row,w.now()) ||
        (isPageReel(row.packet) && row.state.phase === "Reserved" && !!row.flight && row.flight.until <= w.now() &&
          !!tables.pageReels.attempts.find(item.id))) &&
      (w.simulated || row.packet.channel !== "linkedin"), "Select exact published posts or pending provider receipts");
  }
  const updates = [];
  for (const item of items) {
    const row = tables.actions.get(item.id);
    const identity = {id:item.id,channel:row.packet.channel};
    try {
      requireThat(!row.erased && row.fingerprint === item.fingerprint, "Action changed");
      const metrics = await syncSocial(w,productId,{id:item.id});
      updates.push({...identity,state:"verified",metrics});
    } catch (error) {
      const guide = error instanceof XVideoHold || error instanceof InstagramHold ? {nextStep:error.message} : {};
      updates.push({...identity,state:"review",metrics:null,...guide});
    }
  }
  return { productId, simulated:w.simulated, updates };
}
