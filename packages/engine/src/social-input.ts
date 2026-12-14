// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { numberId, SocialFailure } from "./social-network.ts";
import type { SocialAccount, SocialExamples, SocialMetricsInput, SocialPublishInput } from "./social-types.ts";

const videoBase64 = "AAAAGGZ0eXBpc29tAAACAGlzb21pc28y";
const text = "Our community workshop opens on Saturday. The schedule is now available.";
export const socialExamples: SocialExamples = {
  x: { channel: "x", accountId: "101", text },
  facebook: { channel: "facebook", accountId: "102", text },
  instagram: { channel: "instagram", accountId: "103", text, imageUrl: "https://media.example.com/workshop.jpg" },
  mastodon: { channel: "mastodon", accountId: "104", text },
  bluesky: { channel: "bluesky", accountId: "did:plc:abcdefghijklmnopqrstuvwx", text },
  tiktok: { channel: "tiktok", accountId: "rehearsal-creator", videoBase64 },
  youtube: {
    channel: "youtube", accountId: "UCabcdefghijklmnopqrstuv", text, videoBase64,
    title: "Workshop preview", madeForKids: false, containsSyntheticMedia: false, privacyStatus: "private",
  },
};
for (const example of Object.values(socialExamples)) Object.freeze(example);
Object.freeze(socialExamples);

const videoDigest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const xVideoExample = Object.freeze({
  channel: "x", accountId: socialExamples.x.accountId, text, videoBase64, original: true,
  assetHash: videoDigest(Buffer.from(videoBase64, "base64")),
} satisfies SocialPublishInput);
export const reelExample = Object.freeze({
  channel: "instagram", accountId: socialExamples.instagram.accountId, text, videoBase64,
  videoUrl: "https://media.example.com/" + videoDigest(Buffer.from(videoBase64, "base64")) + ".mp4",
} satisfies SocialPublishInput);

const account = S.Struct({
  channel: S.Literals(["x", "facebook", "instagram", "tiktok", "youtube", "mastodon", "bluesky"]),
  accountId: S.NonEmptyString.check(S.isMaxLength(128)),
});
const accountIds = {
  x: numberId, facebook: numberId, instagram: numberId, mastodon: numberId,
  youtube: S.String.check(S.isPattern(/^UC[A-Za-z0-9_-]{22}$/)),
  tiktok: S.String.check(S.isPattern(/^[\w-]{1,128}$/)),
  bluesky: S.String.check(S.isPattern(/^did:plc:[a-z2-7]{24}$/)),
};
const copy = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(5000));
const video = S.NonEmptyString.check(S.isMaxLength(22369624));
const publish = S.Union([
  S.Struct({ channel: S.Literal("x"), accountId: S.String, text: copy, original: S.Literal(true),
    assetHash: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)), videoBase64: video }),
  S.Struct({ channel: S.Literals(["x", "facebook", "mastodon", "bluesky"]), accountId: S.String, text: copy }),
  S.Struct({ channel: S.Literal("instagram"), accountId: S.String, text: copy, imageUrl: S.String.check(S.isMaxLength(2048)) }),
  S.Struct({ channel: S.Literal("instagram"), accountId: S.String, text: copy, videoUrl: S.String.check(S.isMaxLength(2048)), videoBase64: video }),
  S.Struct({ channel: S.Literal("tiktok"), accountId: S.String, videoBase64: video }),
  S.Struct({
    channel: S.Literal("youtube"), accountId: S.String, title: copy.check(S.isMaxLength(100)), text: copy,
    privacyStatus: S.Literals(["private", "unlisted", "public"]), madeForKids: S.Boolean,
    containsSyntheticMedia: S.Boolean, videoBase64: video,
  }),
]);
const metrics = S.Struct({ ...account.fields, receipt: S.NonEmptyString.check(S.isMaxLength(240)) });

function checkAccount(input: SocialAccount, local?: string) {
  S.decodeUnknownSync(accountIds[input.channel])(input.accountId);
  if (!local && input.accountId === socialExamples[input.channel].accountId) {
    throw new SocialFailure("rejected", "Example accounts are for rehearsal only.");
  }
}

function mediaAddress(raw: string, local?: string, digest?: string) {
  const url = new URL(raw);
  const origin = local ? "https://media.example.com" : process.env.AUTOGTM_SOCIAL_INSTAGRAM_MEDIA_ORIGIN;
  const path = digest ? /^\/(?:[\w-]+\/)*[a-f0-9]{64}\.mp4$/ : /^\/(?:[\w-]+\/)*[\w-]+\.jpe?g$/i;
  if (!origin || url.origin !== origin || url.protocol !== "https:" || url.port ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname) || /\.(?:localhost|local|internal)$/.test(url.hostname) ||
    !path.test(url.pathname) || raw !== origin + url.pathname || (digest && !raw.endsWith("/" + digest + ".mp4"))) {
    throw new SocialFailure("rejected", "Expected the reviewed file on the approved HTTPS media origin.");
  }
}

function validateText(input: Exclude<SocialPublishInput, { channel: "tiktok" }>) {
  const limits = { x: 280, facebook: 5000, instagram: 2200, youtube: 5000, bluesky: 300, mastodon: 500 };
  const content = input.text;
  if (content.length > limits[input.channel] || /[\p{Cs}\p{Cc}]/u.test(content.replaceAll("\n", "")) ||
    /[@＠]/.test(content) || (input.channel === "x" && (content.match(/\$[a-z]/gi)?.length ?? 0) > 1) ||
    (input.channel === "bluesky" && Buffer.byteLength(content) > 3000) ||
    (input.channel === "youtube" && (/[<>@＠\p{Cs}\p{Cc}]/u.test(input.title) || /[<>]/.test(content) || Buffer.byteLength(content) > 5000))) {
    throw new SocialFailure("rejected", "Check post length, characters and channel restrictions. Mentions are unsupported.");
  }
}

function videoTrack(bytes:Buffer) {
  let video = false;
  let media = false;
  let boxes = 0;
  const hierarchy = ["moov","trak","mdia"];
  function scan(start:number,end:number,level:number):boolean {
    let pos = start;
    while (pos + 8 <= end) {
      if (++boxes > 4096) return false;
      const length = bytes.readUInt32BE(pos);
      const kind = bytes.toString("latin1",pos+4,pos+8);
      const header = length === 1 ? 16 : 8;
      if (pos + header > end) return false;
      const size = length === 1 ? Number(bytes.readBigUInt64BE(pos+8)) : length || end-pos;
      if (size < header || pos+size > end) return false;
      if (level === 0 && kind === "mdat" && size > header) media = true;
      if (level === 3 && kind === "hdlr" && size >= header+12 &&
        bytes.toString("latin1",pos+header+8,pos+header+12) === "vide") video = true;
      if (kind === hierarchy[level] && !scan(pos+header,pos+size,level+1)) return false;
      pos += size;
    }
    return pos === end;
  }
  return scan(0,bytes.length,0) && video && media;
}

export function readPublish(input: unknown, local?: string) {
  const data = S.decodeUnknownSync(publish, { onExcessProperty: "error" })(input);
  checkAccount(data, local);
  if (data.channel !== "tiktok") validateText(data);
  if ("imageUrl" in data) mediaAddress(data.imageUrl, local);
  if ("videoBase64" in data) {
    const bytes = Buffer.from(data.videoBase64, "base64");
    if (bytes.length > 16777216 || bytes.length < 24 || bytes.toString("base64") !== data.videoBase64 ||
      bytes.toString("latin1", 4, 8) !== "ftyp" || (!local && bytes.length === 24)) {
      throw new SocialFailure("rejected", "Expected canonical base64 MP4 data up to 16 MiB.");
    }
    if (data.channel === "x") {
      if (videoDigest(bytes) !== data.assetHash || /(?:https?:|www\.|[\p{L}\d-]+\.[\p{L}]{2,}|[$＄])/iu.test(data.text)) {
        throw new SocialFailure("rejected", "Use the exact approved MP4 and a caption without links or cashtags.");
      }
      if (!local && !videoTrack(bytes)) {
        throw new SocialFailure("rejected", "Select a complete MP4 with video and media data.");
      }
      if (!local && process.env.AUTOGTM_SOCIAL_X_VIDEO !== "publish") {
        throw new SocialFailure("rejected", "Explicitly enable X video publishing for this user grant.");
      }
    }
    if (data.channel === "instagram") {
      mediaAddress(data.videoUrl, local, videoDigest(bytes));
      return data;
    }
    return { ...data, bytes };
  }
  return data;
}

export function readMetrics(input: unknown, local?: string): SocialMetricsInput {
  const data = S.decodeUnknownSync(metrics, { onExcessProperty: "error" })(input);
  checkAccount(data, local);
  return data;
}

export function postUri(uri: string, accountId: string) {
  const prefix = "at://" + accountId + "/app.bsky.feed.post/";
  if (!uri.startsWith(prefix) || !/^[234567a-z]{13}$/.test(uri.slice(prefix.length))) {
    throw new Error("Invalid Bluesky receipt");
  }
  return uri;
}

export function pagePostId(id: string, accountId: string) {
  if (!id.startsWith(accountId + "_") || !S.is(numberId)(id.slice(accountId.length + 1))) {
    throw new Error("Invalid Page receipt");
  }
  return id;
}
