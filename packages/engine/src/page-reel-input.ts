// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Schema as S } from "effect";
import { pageReelEligible } from "../gen/engine.ts";
import { checkAsset, media } from "./assets.ts";
import { active, identity } from "./authority.ts";
import { previewAction } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, text, type Action, type Tables } from "./records.ts";
import { socialExamples } from "./social-input.ts";
import { numberId } from "./social-network.ts";

const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const caption = text.check(S.isMaxLength(5000), S.makeFilter(value => {
  const plain = value.normalize("NFKC").replaceAll("\n", "");
  return /[\p{L}\p{N}]/u.test(plain) &&
    !/[@\p{Cc}\p{Cs}\p{Cf}]|https?:|www\.|\bbearer\s|(?:password|secret|token|api[_ -]?key)\s*[:=]/iu.test(plain);
}));
const draft = S.Struct({
  id, accountId:id, channel:S.Literal("facebook"), kind:S.Literal("post"), provider:S.Literal(true),
  target:S.Literal("public"), original:S.Literal(true), asset:id, body:caption,
  rights:text, review:text, campaign:id, source:text, dueAt:S.optionalKey(amount),
});
const packet = S.Struct({
  ...draft.fields, productId:id, sender:label, accountHash:hash, assetHash:hash, briefHash:hash,
});

export function pageReelReview(tables:Tables, productId:string, row:Action, simulated:boolean) {
  const p = parse(packet,row.packet);
  const account = tables.accounts.get(p.accountId);
  const pageId = parse(numberId,account.providerId);
  const asset = tables.media.get(p.asset);
  requireThat(simulated || (pageId !== socialExamples.facebook.accountId &&
    !/rehearsal only/i.test(p.review) && !/rehearsal only/i.test(p.rights)),"Example Page and review are for rehearsal only");
  requireThat(p.productId === productId && account.productId === productId && account.id === p.accountId &&
    account.channel === p.channel && account.sender === p.sender && p.accountHash === identity(account) &&
    !row.erased && row.fingerprint === fingerprint(p) && p.assetHash === asset.digest &&
    pageReelEligible(p.original,asset.format === "video/mp4",p.target === "public",!!p.rights,!!p.review),
  "Select the exact reviewed Page, public caption, original MP4 and rights");
  return {pageId,caption:p.body,assetHash:p.assetHash,fingerprint:row.fingerprint};
}
export type PageReelReview = ReturnType<typeof pageReelReview>;

// spec/engine/index.md, "Story: Review one exact action before release"
export function previewPageReel(tables:Tables, productId:string, input:unknown, at:number, simulated:boolean):Action {
  let decoded:typeof draft.Type;
  try { decoded = parse(draft,input); }
  catch { throw new Error("Use one original Page Reel with a public caption, rights and review"); }
  const post = decoded;
  requireThat(active(tables,productId),"Workspace or product paused");
  const row = previewAction(tables,productId,post,at,simulated);
  pageReelReview(tables,productId,row,simulated);
  checkAsset(tables,row.packet);
  return row;
}

export function draftPageReel(workspace:Workspace, productId:string, input:unknown) {
  return workspace.store.transaction(() => {
    const tables = workspace.tables(productId);
    const at = workspace.now();
    const row = previewPageReel(tables,productId,input,at,workspace.simulated);
    return tables.actions.put(row.packet.id,row,at,"original Page Reel draft");
  });
}

function videoTrack(bytes:Buffer) {
  let boxes = 0;
  let data = false;
  let video = false;
  const path = ["moov","trak","mdia"];
  function scan(start:number, end:number, depth:number):boolean {
    let pos = start;
    while (pos + 8 <= end) {
      if (++boxes > 4096) return false;
      const kind = bytes.toString("latin1",pos+4,pos+8);
      const size = bytes.readUInt32BE(pos);
      const header = size === 1 ? 16 : 8;
      if (pos + header > end) return false;
      const n = size === 1 ? Number(bytes.readBigUInt64BE(pos+8)) : size || end-pos;
      if (n < header || pos+n > end || (!pos && n < header+8)) return false;
      if (depth === 0 && kind === "mdat" && n > header) data = true;
      if (depth === 3 && kind === "hdlr" && n >= header+12 &&
        bytes.toString("latin1",pos+header+8,pos+header+12) === "vide") video = true;
      if (kind === path[depth] && !scan(pos+header,pos+n,depth+1)) return false;
      pos += n;
    }
    return pos === end;
  }
  return scan(0,bytes.length,0) && video && data;
}

export function readPageReel(path:string, expected:PageReelReview, simulated:boolean) {
  const {bytes,digest,format} = media(parse(label,path));
  const fixture = bytes.length === 24 && bytes.toString("base64") === socialExamples.tiktok.videoBase64;
  requireThat(format === "video/mp4" && digest === expected.assetHash && bytes.length <= 16 * 1024 * 1024 &&
    ((simulated && fixture) || videoTrack(bytes)), "Provide the exact approved MP4 with a video track, up to 16 MiB");
  return bytes;
}
