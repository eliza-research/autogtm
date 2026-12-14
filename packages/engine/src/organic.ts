// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { pinPublication, publishPin, readPin } from "./pins.ts";
import { startPinsEmulator } from "./pins-emulator.ts";
import { professionalPublication, publishProfessional, readProfessional } from "./professional.ts";
import { startProfessionalEmulator } from "./professional-emulator.ts";
import { threadsPublication, publishThreads, readThreads } from "./threads.ts";
import { startThreadsEmulator } from "./threads-emulator.ts";
import { xVideoPublication } from "./social-xvideo.ts";
import { publication } from "./social-metrics.ts";
import { readPublish } from "./social-input.ts";
import { publishSocial, startSocialEmulator, type SocialOutcome } from "./social.ts";
import type { SocialFlight } from "./social-flight.ts";
import type { SocialTransport } from "./social-types.ts";
import type { Action } from "./records.ts";

export function socialService(channel:string) {
  if (channel === "pinterest") return process.env.PINS_BASE_URL;
  if (channel === "linkedin") return process.env.PROFESSIONAL_BASE_URL;
  if (channel === "threads") return process.env.THREADS_BASE_URL;
  return process.env.SOCIAL_BASE_URL;
}

export function startOrganic(channel:string, sequence:number, snapshot?:unknown) {
  if (channel === "pinterest") return startPinsEmulator(0,sequence,snapshot);
  if (channel === "linkedin") return startProfessionalEmulator(0,sequence,snapshot);
  if (channel === "threads") return startThreadsEmulator(0,sequence,snapshot);
  return startSocialEmulator(0,sequence,snapshot);
}

export function validatePublication(channel:string, request:unknown, simulated:boolean) {
  const mode = simulated ? "local" : undefined;
  if (channel === "pinterest") readPin(request,mode);
  else if (channel === "linkedin") readProfessional(request,mode);
  else if (channel === "threads") readThreads(request,mode);
  else readPublish(request,mode);
}

export async function releasePublication(
  channel:string, request:unknown, local:SocialTransport|undefined, member:boolean, flight:SocialFlight,
):Promise<SocialOutcome> {
  if (channel === "pinterest") return publishPin(request,local,flight);
  if (channel === "linkedin") return publishProfessional(request,local,member ? "member-share-now" : undefined,flight);
  if (channel === "threads") return publishThreads(request,local,flight);
  return publishSocial(request,local,flight);
}

export function publicationStats(
  row:Action, accountId:string|undefined, receipt:string, local?:SocialTransport,
) {
  const { packet } = row;
  const lookup = { channel:packet.channel, accountId, receipt };
  const review = { text:packet.body, submittedAt:row.providerSubmittedAt ?? row.reservedAt ?? row.created };
  if (packet.channel === "x" && packet.assetHash) return xVideoPublication(lookup,local,{...review,assetHash:packet.assetHash});
  if (packet.channel === "pinterest") return pinPublication(lookup,local,{...review,
    boardId:packet.target,title:packet.subject,altText:packet.altText,link:packet.link,assetHash:packet.assetHash});
  if (packet.channel === "threads") return threadsPublication(lookup,local,review);
  if (packet.channel === "linkedin") return professionalPublication(lookup,local,review);
  return publication(lookup,local,packet.privacy,packet.videoUrl ? {caption:packet.body, submittedAt:review.submittedAt} : undefined,
    row.providerStage === undefined ? undefined : row.providerStage !== "upload");
}
