// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { Schema as S } from "effect";
import { numberId, rehearsal, SocialChallenge, SocialFailure } from "./social-network.ts";
import { SocialFlight } from "./social-flight.ts";
import type { SocialMetrics, SocialOutcome, SocialTransport } from "./social-types.ts";

const maxBytes = 8 * 1024 * 1024;
const sha = (value:Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const imageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvYsAAAAASUVORK5CYII=";
export const pinsExample = Object.freeze({
  channel:"pinterest", accountId:"106", boardId:"501", title:"Field Notes studio palette",
  altText:"White sample from the Field Notes studio palette.", text:"An original color sample for our market walk.",
  link:"https://field-notes.example/", original:true, imageBase64, assetHash:sha(Buffer.from(imageBase64, "base64")),
} as const);

const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const plain = (limit:number, multiline = false) => S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(limit), S.makeFilter(value =>
  !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\.|@|\bbearer\s|\bpin[acr][a-z0-9._~-]{12,}|(?:password|token|secret|api[_ -]?key)\s*[:=]/iu
    .test(multiline ? value.replaceAll("\n", "") : value) && /[\p{L}\p{N}]/u.test(value)));
const account = { channel:S.Literal("pinterest"), accountId:numberId };
const content = {
  boardId:numberId, title:plain(100), altText:plain(500), text:plain(800, true),
  link:S.NonEmptyString.check(S.isMaxLength(2048)), assetHash:hash,
};
const packet = S.Struct({ ...account, ...content, original:S.Literal(true),
  imageBase64:S.NonEmptyString.check(S.isMaxLength(Math.ceil(maxBytes / 3) * 4)) });
const lookup = S.Struct({ ...account, receipt:S.NonEmptyString.check(S.isMaxLength(68)) });
const reviewed = S.Struct({ ...content, submittedAt:S.Int.check(S.isBetween({minimum:1, maximum:Number.MAX_SAFE_INTEGER})) });
type Review = typeof reviewed.Type;
const owner = S.Struct({ username:S.String.check(S.isPattern(/^[a-zA-Z0-9_-]{1,64}$/)) });
const user = S.Struct({ id:numberId, ...owner.fields });
const board = S.Struct({ id:numberId, owner, privacy:S.Literal("PUBLIC"), is_ads_only:S.Literal(false) });
const pin = S.Struct({
  id:numberId, board_id:numberId, board_owner:owner, is_owner:S.Literal(true), created_at:S.NonEmptyString,
  media:S.Struct({ media_type:S.Literal("image") }), is_standard:S.optionalKey(S.Literal(true)),
  is_removable:S.optionalKey(S.NullOr(S.Literal(false))), has_been_promoted:S.optionalKey(S.Literal(false)),
  ai_disclosures:S.optionalKey(S.Struct({ values:S.Array(S.Unknown).check(S.isMaxLength(0)) })),
  parent_pin_id:S.optionalKey(S.Null), board_section_id:S.optionalKey(S.Null), sponsor_id:S.optionalKey(S.Null),
  title:S.optionalKey(S.String), description:S.optionalKey(S.String), link:S.optionalKey(S.String), alt_text:S.optionalKey(S.String),
  rehearsal_sha256:S.optionalKey(hash), pin_metrics:S.optionalKey(S.Unknown),
});
const counts = S.Struct({ lifetime_metrics:S.Struct({
  comment:S.Int.check(S.isBetween({minimum:0, maximum:Number.MAX_SAFE_INTEGER})),
}) });

function exact<T>(schema:S.Decoder<T>, input:unknown) {
  return S.decodeUnknownSync(schema, {onExcessProperty:"error"})(input);
}

export function pinDigest(data:Pick<Review, keyof typeof content>) {
  return sha(JSON.stringify([data.boardId, data.title, data.altText, data.text, data.link, data.assetHash]));
}

function commitment(accountId:string, pinId:string, data:Pick<Review, keyof typeof content>) {
  return "pin-" + sha(JSON.stringify([accountId, pinId, pinDigest(data)]));
}

function check(accountId:string, data:Pick<Review, keyof typeof content>, local?:string) {
  if (local !== undefined && local !== "local") rehearsal({ origin:local });
  const url = URL.parse(data.link);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
    (url.href !== data.link && url.origin !== data.link) || !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname) ||
    url.hostname.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    /[?#@%\\=]/.test(data.link) || /\.(?:localhost|local|localdomain|internal|lan|home|arpa|onion|invalid|test)$/.test(url.hostname) ||
    /(?:^|[./_-])(?:admin|auth|login|logout|oauth|password|reset|session|token)(?:[./_-]|$)/i.test(data.link)) {
    throw new SocialFailure("rejected", "Review the public HTTPS product page without parameters or credentials.");
  }
  if (!local && (accountId === pinsExample.accountId || data.boardId === pinsExample.boardId ||
    data.assetHash === pinsExample.assetHash || /(?:^|\.)example(?:\.com|\.org|\.net)?$/.test(url.hostname))) {
    throw new SocialFailure("rejected", "Example images, accounts, boards and destinations are for rehearsal only.");
  }
}

function image(data:typeof packet.Type) {
  const bytes = Buffer.from(data.imageBase64, "base64");
  if (bytes.length > maxBytes || bytes.length < 32 || bytes.toString("base64") !== data.imageBase64 || sha(bytes) !== data.assetHash) {
    throw new SocialFailure("rejected", "Provide the exact approved image of up to 8 MiB in canonical base64.");
  }
  if (bytes.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" && bytes.readUInt32BE(16) && bytes.readUInt32BE(20)) {
    let pixels = false;
    for (let at = 33; at + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(at);
      const type = bytes.toString("latin1", at + 4, at + 8);
      at += 12 + size;
      if (type === "IDAT" && size) pixels = true;
      if (type === "acTL" || type === "IHDR") break;
      if (type === "IEND") {
        if (pixels && !size && at === bytes.length) return "image/png";
        break;
      }
    }
  }
  if (bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
    let frame = false;
    for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff;) {
      const marker = bytes[at + 1];
      const size = bytes.readUInt16BE(at + 2);
      if (size < 2 || at + 2 + size > bytes.length - 2) break;
      if (marker === 0xc0 || marker === 0xc2) frame = size >= 11 && !!bytes.readUInt16BE(at + 5) && !!bytes.readUInt16BE(at + 7);
      if (marker === 0xda && frame && size >= 8 && at + size + 4 < bytes.length) return "image/jpeg";
      at += size + 2;
    }
  }
  throw new SocialFailure("rejected", "Use one reviewed static PNG or baseline or progressive JPEG.");
}

export function readPin(input:unknown, local?:string) {
  try {
    const data = exact(packet, input);
    check(data.accountId, data, local);
    image(data);
    return data;
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new SocialFailure("rejected", "Expected one original Pin, board ID, account, accessible description and approved image.");
  }
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
function connection(local?:string, flight?:SocialFlight) {
  const token = local ? "rehearsal-pinterest" : process.env.AUTOGTM_SOCIAL_PINTEREST_TOKEN;
  if (!token || token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)
    || (!local && (!token.startsWith("pina") || token.length <= 4 || process.env.AUTOGTM_SOCIAL_PINTEREST_ACCESS !== "standard"))) {
    throw new SocialFailure("takeover", "Check the Pinterest user OAuth grant and confirm Standard access.");
  }
  const signal = AbortSignal.timeout(local ? 5000 : 30000);
  async function request<T>(schema:S.Decoder<T>, path:string, body?:object) {
    const url = (local ?? "https://api.pinterest.com") + "/v5/" + path;
    const encoded = body && JSON.stringify(body);
    const headers = { authorization:"Bearer " + token, accept:"application/json",
      ...(encoded ? { "content-type":"application/json", "content-length":String(Buffer.byteLength(encoded)) } : {}) };
    const start = () => new Promise<IncomingMessage>((resolve, reject) => {
      const options = { method:encoded ? "POST" : "GET", signal, headers, agent:false, rejectUnauthorized:true };
      const req = local ? http(url, options, resolve) : https(url, options, resolve);
      req.once("error", reject);
      req.end(encoded);
    });
    const response = await (encoded ? SocialFlight.write(local,flight,start) : start());
    const status = response.statusCode ?? 0;
    if ((status !== 200 && !(encoded && status === 201)) || !/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
      response.destroy();
      if (status === 401 || status === 403) throw new SocialChallenge(flight);
      if ([400,404,405,410,413,415,422,429].includes(status)) throw new SocialFailure("rejected", "Pinterest declined the request.");
      throw new Error("Unexpected Pinterest response");
    }
    const chunks:Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      if (!Buffer.isBuffer(chunk) || (size += chunk.length) > 262144) throw new Error("Invalid response size");
      chunks.push(chunk);
    }
    const value:unknown = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(Buffer.concat(chunks)));
    if (!response.complete || !value || typeof value !== "object" || "error" in value || "errors" in value ||
      "code" in value || "pin_id" in value || "ids" in value || "success" in value) throw new Error("Ambiguous Pinterest response");
    return S.decodeUnknownSync(schema)(value);
  }
  async function verify(accountId:string, boardId:string) {
    const member = await request(user, "user_account");
    if (member.id !== accountId) throw new SocialFailure("takeover", "Pinterest account differs from approval.");
    const target = await request(board, "boards/" + boardId);
    if (target.id !== boardId || target.owner.username !== member.username) {
      throw new SocialFailure("takeover", "Check the owned Pinterest board and account.");
    }
    return member.username;
  }
  async function audit(accountId:string, id:string, expected:Review, metrics:boolean) {
    const username = await verify(accountId, expected.boardId);
    const row = await request(pin, "pins/" + id + (metrics ? "?pin_metrics=true" : ""));
    const created = Date.parse(row.created_at);
    const copy = row.title === expected.title && row.description === expected.text &&
      row.alt_text === expected.altText && row.link === expected.link;
    const absent = row.title === undefined && row.description === undefined && row.alt_text === undefined && row.link === undefined;
    const matched = local ? row.rehearsal_sha256 === pinDigest(expected) && (absent || copy) : !row.rehearsal_sha256 && copy;
    if (!matched || row.id !== id || row.board_id !== expected.boardId || row.board_owner.username !== username ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]00:00)$/.test(row.created_at) ||
      !Number.isFinite(created) || new Date(created).toISOString().slice(0,19) !== row.created_at.slice(0,19) ||
      created < expected.submittedAt - 60000 || created > Math.min(Date.now() + 60000, expected.submittedAt + 86400000)) {
      throw new Error("Pin readback does not match the approved action");
    }
    return S.is(counts)(row.pin_metrics) ? row.pin_metrics.lifetime_metrics.comment : null;
  }
  return { request, verify, audit };
}

export async function publishPin(input:unknown, transport?:SocialTransport, flight?:SocialFlight):Promise<SocialOutcome> {
  let attempted = false;
  let receipt:string | undefined;
  try {
    const local = rehearsal(transport);
    const data = readPin(input, local);
    SocialFlight.require(local,flight);
    const client = connection(local,flight);
    await client.verify(data.accountId, data.boardId);
    const media_source = { source_type:"image_base64", content_type:image(data), data:data.imageBase64 };
    const submittedAt = Date.now();
    attempted = true;
    const { id } = await client.request(S.Struct({ id:numberId }), "pins", {
      board_id:data.boardId, title:data.title, description:data.text, alt_text:data.altText, link:data.link, media_source,
    });
    if (id === data.accountId || id === data.boardId) throw new Error("Invalid Pin acknowledgement");
    receipt = local ? id : commitment(data.accountId, id, data);
    await client.audit(data.accountId, id, { ...data, submittedAt }, false);
    return { state:"confirmed", receipt, text:"Pinterest confirmed the reviewed image Pin on the selected board." };
  } catch (error) {
    if (!receipt && error instanceof SocialFailure) return { state:error.state, text:error.message };
    if (!attempted) return { state:"rejected", text:"Verify the account, public board and original Pin before submitting." };
    return { state:"uncertain", ...(receipt ? { receipt } : {}), text:"Verify the original Pin independently. Do not submit again." };
  }
}

export async function pinPublication(input:unknown, transport:SocialTransport | undefined, review:unknown):
Promise<{ receipt:string; result:SocialMetrics }> {
  try {
    const local = rehearsal(transport);
    const { accountId, receipt } = exact(lookup, input);
    const expected = exact(reviewed, review);
    check(accountId, expected, local);
    const id = exact(numberId, local ? receipt : process.env.AUTOGTM_SOCIAL_PINTEREST_PIN_ID);
    if (id === accountId || id === expected.boardId || (!local && receipt !== commitment(accountId, id, expected))) {
      throw new Error("Unrelated Pin");
    }
    const comments = await connection(local).audit(accountId, id, expected, true);
    return { receipt, result:{ views:null, likes:null, comments, shares:null } };
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new Error("Check the reviewed Pin, owner, board and original ID. Do not resubmit.", { cause:error });
  }
}
