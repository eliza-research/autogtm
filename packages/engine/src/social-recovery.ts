// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
import { Schema as S } from "effect";
import { candidateMatches, mayRecover, recoverSocial } from "../gen/engine.ts";
import { identity } from "./authority.ts";
import { distinctXPost, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { publicationStats } from "./organic.ts";
import { id, label, type Action } from "./records.ts";
import { measure } from "./report.ts";
import { numberId, rehearsalIdentity, SocialChallenge } from "./social-network.ts";
import { InstagramHold } from "./social-reels.ts";
import type { SocialTransport } from "./social-types.ts";
import { xId } from "./social-x-proof.ts";
import { recoverXVideo, XVideoHold } from "./social-xvideo.ts";

export const socialLookup = S.Union([
  S.Struct({id,postId:numberId,fingerprint:id,reviewer:label,assetHash:S.optionalKey(S.String.check(S.isPattern(/^[a-f0-9]{64}$/)))}),
  S.Struct({id}),
]);

export function pendingPublication(row:Action,at:number) {
  const reserved = row.state.phase === "Reserved";
  return (row.state.phase === "Uncertain" || (reserved && !!row.flight)) &&
    recoverSocial(!!row.pendingReceipt,reserved,row.flight?.until ?? 0,at);
}

async function verify(
  row:Action, accountId:string, input:typeof socialLookup.Type, receipt:string, local?:SocialTransport,
) {
  const {packet} = row;
  const legacy = packet.channel === "x" && packet.assetHash && row.state.phase === "Confirmed" && S.is(xId)(receipt)
    ? receipt : undefined;
  if (!("postId" in input)) {
    if (legacy) throw new XVideoHold("Verify this original X post using social-metrics with its postId, fingerprint and reviewer.");
    return publicationStats(row,accountId,receipt,local);
  }
  requireThat((row.state.phase !== "Confirmed" || legacy) && input.fingerprint === row.fingerprint,
    "Select the exact held video or legacy X post");
  if (packet.channel === "x" && packet.assetHash && packet.original) {
    const review = {text:packet.body,assetHash:packet.assetHash,submittedAt:row.providerSubmittedAt ?? row.reservedAt ?? row.created};
    return recoverXVideo({channel:"x",accountId,receipt:row.pendingReceipt ?? receipt},local,review,input.postId,input.assetHash,legacy);
  }
  requireThat(packet.channel === "instagram" && packet.videoUrl && !input.assetHash,"Select an X video or Instagram Reel");
  const pair = /^container:([1-9]\d{0,29})(?::media:([1-9]\d{0,29}))?$/.exec(receipt);
  if (!pair || !candidateMatches(row.providerStage === "upload", pair[2] ?? "", input.postId)) {
    throw new InstagramHold("The supplied media ID does not match an attempted Instagram publication.");
  }
  return publicationStats(row,accountId,"container:"+pair[1]+":media:"+input.postId,local);
}

export async function readSocial(workspace:Workspace, productId:string, value:unknown, local?:SocialTransport, originHash?:string) {
  const input = parse(socialLookup,value);
  const tables = workspace.tables(productId);
  const row = tables.actions.get(input.id);
  const {packet} = row;
  const pending = pendingPublication(row,workspace.now());
  const receipt = pending ? row.pendingReceipt : row.state.phase === "Confirmed" ? row.receipt : undefined;
  requireThat(packet.provider && receipt && !row.erased && packet.productId === productId && packet.id === input.id &&
    row.fingerprint === fingerprint(packet),"No recoverable social receipt or an active execution still holds it");
  function account() {
    const linked = tables.accounts.get(packet.accountId);
    requireThat(!!local === workspace.simulated && linked.providerId && identity(linked) === packet.accountHash &&
      mayRecover(linked.productId === productId,!linked.takeover && !linked.suspended,true),"Select a healthy connected service");
    return linked.providerId;
  }
  const owner = account();
  const proof = await verify(row,owner,input,receipt,local).catch(error => {
    if (error instanceof SocialChallenge) {
      workspace.run(productId,"challenge",{id:packet.accountId,evidence:"Social provider refused access during receipt verification"});
    }
    throw error;
  });
  const {result,receipt:published} = proof;
  if (originHash) requireThat(local && fingerprint(await rehearsalIdentity(local)) === originHash,"Use the original rehearsal service");
  const attested = "attested" in proof && proof.attested === true;
  workspace.store.transaction(() => {
    const current = tables.actions.get(input.id);
    const at = workspace.now();
    requireThat(account() === owner && fingerprint(current) === fingerprint(row),"Publication changed during lookup");
    const reviewer = "reviewer" in input ? input.reviewer : "provider verification";
    if (pending) {
      requireThat(pendingPublication(current,at),"Another execution holds this action");
      settle(tables,{id:input.id,outcome:"confirmed",evidence:published,reviewer},at,undefined,undefined,published);
    } else if (current.receipt !== published) {
      requireThat("postId" in input && packet.channel === "x" && packet.assetHash && current.receipt === input.postId &&
        published.startsWith("xvideo:"+input.postId+":"),"Receipt changed during lookup");
      distinctXPost(tables,input.id,input.postId);
      tables.actions.put(input.id,{...current,receipt:published,result:published},at,"verified legacy X post "+fingerprint(reviewer));
    }
    if (attested) {
      requireThat("assetHash" in input && input.assetHash && input.assetHash === packet.assetHash,"Original asset attestation required");
      const mediaAttestation = {at,reviewer,assetHash:input.assetHash};
      tables.actions.put(input.id,{...tables.actions.get(input.id),mediaAttestation},at,"human-attested original video");
    }
  });
  if (Object.values(result).some(count => count !== null)) workspace.store.transaction(() => {
    const at = workspace.now();
    requireThat(tables.actions.get(input.id).receipt === published,"Publication changed");
    measure(tables,{actionId:input.id,observed:at,evidence:published,views:result.views,
      ...Object.fromEntries(Object.entries(result).filter(([,value]) => value !== null))},at);
  });
  return attested || row.mediaAttestation ? {...result,verification:"human-attested"} : result;
}
