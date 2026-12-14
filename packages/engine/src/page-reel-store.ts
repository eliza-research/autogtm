// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Schema as S } from "effect";
import { fingerprint, requireThat, type Ledger } from "./ledger.ts";
import type { Action } from "./records.ts";

const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const timestamp = S.Int.check(S.isBetween({minimum:1,maximum:9_000_000_000_000}));
const receipt = S.String.check(S.isPattern(/^page-reel:[1-9]\d{0,29}$/));
const stage = S.Literals(["reserved","starting","started","uploading","uploaded","finishing","acknowledged"]);
const progress = S.Struct({
  fingerprint:hash, submittedAt:timestamp, size:S.Int.check(S.isBetween({minimum:24,maximum:16_777_216})), phase:stage,
  videoId:S.optionalKey(S.String.check(S.isPattern(/^[1-9]\d{0,29}$/))),
  pendingReceipt:S.NonEmptyString.check(S.isMaxLength(160)), hold:S.optionalKey(S.Literal(true)),
  createdAt:S.optionalKey(timestamp), verifiedReceipt:S.optionalKey(receipt),
});
export const pageReelPlays = S.Int.check(S.isBetween({minimum:0,maximum:Number.MAX_SAFE_INTEGER}));
const observation = S.Struct({receipt,fingerprint:hash,observed:timestamp,plays:pageReelPlays});
export type PageReelProgress = typeof progress.Type;

export function pageReelStorage(store:Ledger, scope:string) {
  return {
    attempts:store.collection(scope,"page-reel",progress),
    latest:store.collection(scope,"page-reel-plays",observation),
    samples:store.collection(scope,"page-reel-sample",observation),
  };
}

export function isPageReel(packet:Action["packet"]) {
  return packet.provider === true && packet.kind === "post" && packet.channel === "facebook" &&
    (packet.asset !== undefined || packet.assetHash !== undefined || packet.original !== undefined);
}

export function requirePageReelReceipt(storage:ReturnType<typeof pageReelStorage>, row:Action, evidence:string) {
  if (!isPageReel(row.packet)) return;
  const attempt = storage.attempts.get(row.packet.id);
  requireThat(!row.erased && row.reviewedBy && row.state.attempts === 1 && row.fingerprint === fingerprint(row.packet) &&
    attempt.fingerprint === row.fingerprint && row.packet.original && row.packet.assetHash && row.packet.target === "public" &&
    attempt.phase === "acknowledged" && !attempt.hold && attempt.videoId && attempt.createdAt &&
    attempt.verifiedReceipt === evidence && evidence === "page-reel:"+attempt.videoId,
  "Use read-only Page Reel verification for this approved upload");
}
