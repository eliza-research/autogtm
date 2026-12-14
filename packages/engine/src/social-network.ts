// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { Schema as S } from "effect";
import { SocialFlight } from "./social-flight.ts";
import type { SocialAccount, SocialChannel, SocialTransport } from "./social-types.ts";

const providers = {
  x: "https://api.x.com",
  facebook: "https://graph.facebook.com",
  instagram: "https://graph.facebook.com",
  youtube: "https://www.googleapis.com",
  tiktok: "https://open.tiktokapis.com",
  bluesky: "https://bsky.social",
  mastodon: "https://mastodon.social",
};

const uploads = {
  youtube: [providers.youtube, "https://youtube.googleapis.com"],
  tiktok: ["https://open-upload.tiktokapis.com", "https://upload.us.tiktokapis.com"],
};

export const graph = "/v27.0/";
export const numberId = S.String.check(S.isPattern(/^[1-9]\d{0,29}$/));
export const videoId = S.String.check(S.isPattern(/^[A-Za-z0-9_-]{11}$/));
export const tiktokId = S.String.check(S.isMaxLength(64), S.isPattern(/^v_inbox_file~[A-Za-z0-9._~-]+$/));
export const nodeId = S.Struct({ id: numberId });
export const ok = S.Struct({ code: S.Literal("ok") });

export function single<T>(items: readonly T[]): T {
  if (items.length !== 1) throw new Error("Expected a single provider record");
  return items[0];
}

export function sameId(expected: string, observed: string) {
  if (expected !== observed) throw new Error("Mismatched provider record");
}

export class SocialFailure extends Error {
  readonly state: "rejected" | "takeover";
  constructor(state: "rejected" | "takeover", message: string) {
    super(message);
    this.state = state;
  }
}

// spec/engine/index.md, "Story: Lease a healthy account and resolve takeover"
export class SocialChallenge extends SocialFailure {
  constructor(flight?:SocialFlight) {
    super("takeover","Verify account access and resolve the provider challenge.");
    flight?.challenge();
  }
}

export function rehearsal(transport?: SocialTransport) {
  if (transport === undefined) return;
  const { origin } = S.decodeUnknownSync(S.Struct({ origin: S.String }))(transport);
  const url = new URL(origin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || Number(url.port) < 1024 || url.origin !== origin) {
    throw new SocialFailure("rejected", "Expected an exact loopback origin with a port.");
  }
  return origin;
}

export async function rehearsalIdentity(transport: SocialTransport) {
  const origin = rehearsal(transport);
  if (!origin) throw new Error("Expected a loopback service");
  const response = await fetch(origin + "/health", { redirect:"error", signal:AbortSignal.timeout(5000) });
  const instance = response.headers.get("x-autogtm-instance");
  await response.body?.cancel();
  if (!response.ok || !instance || !/^[a-f0-9]{32}$/.test(instance)) throw new Error("Cannot verify rehearsal service");
  return [origin, instance];
}

function bearer(channel: SocialChannel, local?: string) {
  if (local) return "Bearer rehearsal-" + channel;
  const token = process.env["AUTOGTM_SOCIAL_" + channel.toUpperCase() + "_TOKEN"];
  if (!token || token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new SocialFailure("takeover", "Configure the provider's user or Page access token.");
  }
  return "Bearer " + token;
}

export function decodeSocialResponse<T>(bytes: Uint8Array, schema: S.Decoder<T>): T {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const data: unknown = JSON.parse(source, (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && !Number.isSafeInteger(value) && /^\d{16,30}$/.test(context?.source ?? "")
      ? context?.source : value);
  if (data && typeof data === "object" && ("errors" in data || ("success" in data && data.success === false) ||
    ("error" in data && !S.is(ok)(data.error)))) throw new Error("Provider error");
  return S.decodeUnknownSync(schema)(data);
}

async function decode<T>(response: IncomingMessage, schema: S.Decoder<T>): Promise<T> {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
    response.destroy();
    throw new Error("Expected a JSON response");
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk) || size + chunk.length > 262144) throw new Error("Invalid response size");
    size += chunk.length;
    parts.push(chunk);
  }
  if (!response.complete) throw new Error("Truncated response");
  return decodeSocialResponse(Buffer.concat(parts), schema);
}

type Session = { channel: SocialChannel; origin: string; local?: string; authorization: string; signal: AbortSignal; flight?:SocialFlight };
type Request = { method?: string; headers?: Record<string, string>; body?: Uint8Array | string };

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
async function send(session: Session, url: string, init: Request, authenticated = true) {
  const headers = { ...init.headers };
  if (authenticated) headers.authorization = session.authorization;
  if (init.body !== undefined) headers["content-length"] = String(Buffer.byteLength(init.body));
  const start = () => new Promise<IncomingMessage>((resolve, reject) => {
    const options = { method: init.method ?? "GET", headers, signal: session.signal, agent: false, rejectUnauthorized: true };
    const request = session.local ? http(url, options, resolve) : https(url, options, resolve);
    request.once("error", reject);
    request.end(init.body);
  });
  const read = !init.method || (session.channel === "tiktok" && init.method === "POST" &&
    (url === session.origin + "/v2/post/publish/status/fetch/" ||
      url === session.origin + "/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count"));
  const response = await (read ? start() : SocialFlight.write(session.local,session.flight,start));
  const status = response.statusCode ?? 0;
  if (status === 200 || status === 201) return response;
  response.destroy();
  if (status === 401 || status === 403) {
    throw new SocialChallenge(session.flight);
  }
  if (status === 429) throw new SocialFailure("rejected", "Provider rate limit reached.");
  if ([400, 404, 405, 410, 413, 415, 422].includes(status)) {
    throw new SocialFailure("rejected", "Provider refused the request.");
  }
  throw new Error("Unexpected provider response");
}

export function uploadAddress(raw: string, channel: keyof typeof uploads, local?: string) {
  const url = URL.parse(raw);
  const origins = local ? [local] : uploads[channel];
  const path = channel === "tiktok" ? "/video/" : "/upload/youtube/v3/videos";
  const query = url?.searchParams;
  if (!url || !query || raw.length > (channel === "tiktok" ? 256 : 4096) ||
    !origins.includes(url.origin) || !raw.startsWith(url.origin + path + "?") ||
    url.username || url.password || raw.includes("#") || url.pathname !== path || url.href !== raw ||
    !query.get("upload_id") || query.getAll("upload_id").length !== 1 ||
    (channel === "tiktok" && (!query.get("upload_token") || query.getAll("upload_token").length !== 1)) ||
    (channel === "youtube" && (query.get("uploadType") !== "resumable" || query.getAll("uploadType").length !== 1))) {
    throw new SocialFailure("takeover", "Provider returned an unapproved upload destination.");
  }
  return url.href;
}

export function connect(channel: SocialChannel, local?: string, flight?:SocialFlight) {
  if (local !== undefined) rehearsal({ origin: local });
  const session: Session = {
    channel, flight, origin: local ?? providers[channel], local, authorization: bearer(channel, local),
    signal: AbortSignal.timeout(local ? 3000 : 30000),
  };
  async function request<T>(schema: S.Decoder<T>, path: string, data?: object) {
    if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Expected a provider path");
    const init = data === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify(data),
    };
    return decode(await send(session, session.origin + path, init), schema);
  }
  async function finalizeX<T>(schema: S.Decoder<T>, id: string) {
    if (channel !== "x" || !S.is(numberId)(id)) throw new Error("Mismatched upload provider");
    const url = session.origin + "/2/media/upload/" + id + "/finalize";
    return decode(await send(session, url, { method: "POST" }), schema);
  }
  async function uploadTikTok(raw: string, bytes: Uint8Array<ArrayBuffer>) {
    if (channel !== "tiktok") throw new Error("Mismatched upload provider");
    const url = uploadAddress(raw, "tiktok", session.local);
    const response = await send(session, url, {
      method: "PUT", body: bytes,
      headers: { "content-type": "video/mp4", "content-range": "bytes 0-" + (bytes.length - 1) + "/" + bytes.length },
    }, false);
    response.destroy();
    if (response.statusCode !== 201) throw new Error("Missing upload acknowledgement");
  }
  async function uploadYouTube(metadata: object, bytes: Uint8Array<ArrayBuffer>) {
    if (channel !== "youtube") throw new Error("Mismatched upload provider");
    const init = await send(session, session.origin + "/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=false", {
      method: "POST", body: JSON.stringify(metadata),
      headers: {
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": "video/mp4", "x-upload-content-length": String(bytes.length),
      },
    });
    init.destroy();
    if (init.statusCode !== 200) throw new Error("Invalid upload session");
    const url = uploadAddress(init.headers.location ?? "", "youtube", session.local);
    const response = await send(session, url, { method: "PUT", body: bytes, headers: { "content-type": "video/mp4" } });
    if (response.statusCode !== 201) {
      response.destroy();
      throw new Error("Missing upload acknowledgement");
    }
    return decode(response, youtubeVideo);
  }
  const checkpoint = (receipt:string,stage:"upload"|"publishing"|"candidate") => flight?.checkpoint(receipt,stage);
  return { request, finalizeX, uploadTikTok, uploadYouTube, checkpoint, challenge:() => flight?.challenge() };
}

export type SocialClient = ReturnType<typeof connect>;
export const youtubeVideo = S.Struct({
  id: videoId,
  snippet: S.Struct({ channelId: S.NonEmptyString }),
  status: S.Struct({
    privacyStatus: S.Literals(["private", "public", "unlisted"]),
    uploadStatus: S.Literals(["uploaded", "processed", "failed", "rejected", "deleted"]),
  }),
});

async function currentAccount({ request }: SocialClient, channel: SocialChannel) {
  switch (channel) {
    case "facebook": return (await request(nodeId, graph + "me?fields=id")).id;
    case "instagram": return (await request(S.Struct({ instagram_business_account: nodeId }), graph + "me?fields=instagram_business_account")).instagram_business_account.id;
    case "x": return (await request(S.Struct({ data: nodeId }), "/2/users/me")).data.id;
    case "mastodon": return (await request(nodeId, "/api/v1/accounts/verify_credentials")).id;
    case "bluesky": return (await request(S.Struct({ did: S.NonEmptyString, handle: S.NonEmptyString }), "/xrpc/com.atproto.server.getSession")).did;
    case "tiktok": {
      const schema = S.Struct({ data: S.Struct({ user: S.Struct({ open_id: S.NonEmptyString }) }), error: ok });
      return (await request(schema, "/v2/user/info/?fields=open_id")).data.user.open_id;
    }
    case "youtube": {
      const schema = S.Struct({ items: S.Array(S.Struct({ id: S.NonEmptyString })) });
      return single((await request(schema, "/youtube/v3/channels?part=id&mine=true")).items).id;
    }
  }
}

export async function verifyAccount(client: SocialClient, account: SocialAccount) {
  if (await currentAccount(client, account.channel) !== account.accountId) {
    throw new SocialFailure("takeover", "Authenticated account differs from the reviewed account.");
  }
}
