// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { Schema as S } from "effect";
import { decodeSocialResponse, rehearsal, SocialChallenge, SocialFailure } from "./social-network.ts";
import { SocialFlight } from "./social-flight.ts";
import type { SocialMetrics, SocialOutcome, SocialTransport } from "./social-types.ts";

export const linkedinExample = Object.freeze({
  channel: "linkedin", accountId: "rehearsal-member", text: "Our community workshop opens on Saturday. The schedule is now available.",
} as const);

const member = S.String.check(S.isPattern(/^[A-Za-z0-9_-]{1,128}$/));
const author = S.String.check(S.isPattern(/^urn:li:person:[A-Za-z0-9_-]{1,128}$/));
const postId = S.String.check(S.isPattern(/^urn:li:(?:share|ugcPost):[1-9][0-9]{0,18}$/));
const copy = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(3000),
  S.makeFilter(value => !/[@＠\p{Cs}\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value.replaceAll("\n", ""))));
const account = { channel: S.Literal("linkedin"), accountId: member };
const publish = S.Struct({ ...account, text: copy });
const lookup = S.Struct({ ...account, receipt: postId });
const instant = S.Int.check(S.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }));
const reviewed = S.Struct({ text: copy, submittedAt: instant });
export type ProfessionalReview = typeof reviewed.Type;
const projection = S.Struct({ id: member });
const prior = S.Struct({ elements: S.Array(S.Struct({ id: postId, author })).check(S.isMaxLength(1)) });
const empty = S.Array(S.Unknown).check(S.isMaxLength(0));
const properties = {
  id: postId, author, createdAt: instant, publishedAt: S.optionalKey(instant), lastModifiedAt: S.optionalKey(instant),
  lifecycleState: S.Literal("PUBLISHED"), visibility: S.Literal("PUBLIC"),
  isReshareDisabledByAuthor: S.optionalKey(S.Literal(false)),
  distribution: S.Struct({
    feedDistribution: S.Literal("MAIN_FEED"), targetEntities: S.optionalKey(empty),
    thirdPartyDistributionChannels: S.optionalKey(empty),
  }),
  lifecycleStateInfo: S.optionalKey(S.Struct({
    isEditedByAuthor: S.optionalKey(S.Literal(false)), contentStatus: S.optionalKey(S.Null), reviewStatus: S.optionalKey(S.Null),
  })),
};
const published = S.Struct({ ...properties, commentary: S.NonEmptyString });
const replayed = S.Struct({ ...properties, rehearsal_commentary_sha256: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)) });
const metric = S.Literals(["COMMENT", "RESHARE"]);
const metricKey = "com.linkedin.adsexternalapi.memberanalytics.v1.CreatorPostAnalyticsMetricTypeV1";
const totals = S.Struct({
  elements: S.Array(S.Struct({
    targetEntity: S.Union([S.Struct({ share: postId }), S.Struct({ ugc: postId })]),
    metricType: S.Union([metric, S.Struct({ [metricKey]: metric })]),
    count: S.Int.check(S.isBetween({ minimum: 0, maximum: 9_000_000_000_000 })),
  })).check(S.isMaxLength(1)),
  paging: S.optionalKey(S.Struct({
    start: S.Literal(0), count: S.Int.check(S.isGreaterThanOrEqualTo(0)), links: empty,
    total: S.optionalKey(S.Literals([0, 1])),
  })),
});

function exact<T>(schema: S.Decoder<T>, data: unknown) {
  return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(data);
}

function memberCheck(accountId: string, local?: string) {
  if (local !== undefined && local !== "local") rehearsal({ origin: local });
  if ((accountId === linkedinExample.accountId) !== (local !== undefined)) {
    throw new SocialFailure("rejected", "Keep the LinkedIn rehearsal member separate from live accounts.");
  }
}

function commentary(text: string) {
  const encoded = Array.from(text, char => "\\|{}@[]()<>#*_~".includes(char) ? "\\" + char : char).join("");
  if (encoded.length > 3000) throw new SocialFailure("rejected", "Shorten the reviewed LinkedIn text.");
  return encoded;
}

export function readProfessional(input: unknown, local?: string) {
  try {
    const data = exact(publish, input);
    memberCheck(data.accountId, local);
    commentary(data.text);
    return data;
  } catch {
    throw new SocialFailure("rejected", "Check the LinkedIn member and plain text. Mentions and media are unsupported.");
  }
}

function acknowledgement(response: IncomingMessage) {
  const value = response.headers["x-restli-id"];
  if (response.headersDistinct["x-restli-id"]?.length !== 1 || typeof value !== "string" || value.length > 80) {
    throw new Error("Expected one LinkedIn post identifier");
  }
  const decoded = decodeURIComponent(value);
  if (value !== decoded && value !== encodeURIComponent(decoded)) throw new Error("Invalid receipt encoding");
  return exact(postId, decoded);
}

async function bytes(response: IncomingMessage) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk) || (length += chunk.length) > 262144) throw new Error("Oversized LinkedIn response");
    chunks.push(chunk);
  }
  if (!response.complete) throw new Error("Truncated LinkedIn response");
  return Buffer.concat(chunks);
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
function connection(local?: string, flight?:SocialFlight) {
  const token = local ? "rehearsal-linkedin" : process.env.AUTOGTM_SOCIAL_LINKEDIN_TOKEN;
  if (!token || token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || (!local && token.startsWith("rehearsal-"))) {
    throw new SocialFailure("takeover", "Configure the approved LinkedIn member credential.");
  }
  const signal = AbortSignal.timeout(local ? 5000 : 30000);
  async function send(path: string, body?: object) {
    const url = (local ?? "https://api.linkedin.com") + path;
    const data = body === undefined ? undefined : JSON.stringify(body);
    const headers = {
      authorization: "Bearer " + token, accept: "application/json", "x-restli-protocol-version": "2.0.0",
      ...(path.startsWith("/rest/") ? { "linkedin-version": "202611" } : {}),
      ...(data ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(data)) } : {}),
    };
    const start = () => new Promise<IncomingMessage>((resolve, reject) => {
      const options = { method: data ? "POST" : "GET", headers, agent: false, signal, rejectUnauthorized: true };
      const request = local ? http(url, options, resolve) : https(url, options, resolve);
      request.once("error", reject);
      request.end(data);
    });
    const response = await (data ? SocialFlight.write(local,flight,start) : start());
    const status = response.statusCode;
    if (status === (data ? 201 : 200)) return response;
    response.destroy();
    if (status === 401 || status === 403) throw new SocialChallenge(flight);
    if (status === 429) throw new SocialFailure("rejected", "LinkedIn rate limit reached.");
    if (status === 400 || status === 404 || status === 405 || status === 413 || status === 415) {
      throw new SocialFailure("rejected", "LinkedIn refused this request.");
    }
    throw new Error("Unexpected LinkedIn response");
  }
  async function get(path: string) {
    const response = await send(path);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
      response.destroy();
      throw new Error("Expected LinkedIn JSON");
    }
    return decodeSocialResponse(await bytes(response), S.Unknown);
  }
  return { send, get };
}
type Client = ReturnType<typeof connection>;

async function verifyMember(client: Client, expected: string) {
  const { id } = S.decodeUnknownSync(projection)(await client.get("/v2/me?projection=(id)"));
  if (id !== expected) throw new SocialFailure("takeover", "LinkedIn member differs from the reviewed account.");
  return "urn:li:person:" + id;
}

async function verifyReadAccess(client: Client, owner: string) {
  const path = "/rest/posts?author=" + encodeURIComponent(owner) + "&q=author&count=1&fields=id,author";
  const page = S.decodeUnknownSync(prior)(await client.get(path));
  if (page.elements.some(row => row.author !== owner)) throw new SocialFailure("takeover", "Unexpected LinkedIn author.");
}

async function inspectPost(client: Client, owner: string, receipt: string, review: ProfessionalReview, local?: string) {
  const expected = commentary(review.text);
  const data = await client.get("/rest/posts/" + encodeURIComponent(receipt) + "?viewContext=READER");
  const record = local ? exact(S.Union([published, replayed]), data) : exact(published, data);
  const matches = "commentary" in record ? record.commentary === expected :
    record.rehearsal_commentary_sha256 === createHash("sha256").update(expected).digest("hex");
  const latest = Date.now() + 60000;
  if (!matches || record.id !== receipt || record.author !== owner || record.createdAt < review.submittedAt - 60000 ||
      record.createdAt > Math.min(latest, review.submittedAt + 90000) ||
      (record.publishedAt !== undefined && (record.publishedAt < record.createdAt || record.publishedAt > latest))) {
    throw new Error("LinkedIn post did not match the reviewed submission");
  }
}

export async function publishProfessional(
  input: unknown, transport?: SocialTransport, intent?: "member-share-now", flight?:SocialFlight,
): Promise<SocialOutcome> {
  let attempted = false;
  let receipt: string | undefined;
  try {
    const local = rehearsal(transport);
    if (local ? intent !== undefined : intent !== "member-share-now") {
      return { state: "takeover", text: "LinkedIn requires immediate sharing by the member after a public post preview." };
    }
    const post = readProfessional(input, local);
    SocialFlight.require(local,flight);
    const client = connection(local,flight);
    const author = await verifyMember(client, post.accountId);
    await verifyReadAccess(client, author);
    const body = {
      author, commentary: commentary(post.text), visibility: "PUBLIC", lifecycleState: "PUBLISHED",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      isReshareDisabledByAuthor: false,
    };
    const submittedAt = Date.now();
    attempted = true;
    const response = await client.send("/rest/posts", body);
    try {
      receipt = acknowledgement(response);
      const payload = await bytes(response);
      if (payload.length && exact(S.Struct({ id: postId }), decodeSocialResponse(payload, S.Unknown)).id !== receipt) {
        receipt = undefined;
        throw new Error("Conflicting post IDs");
      }
    } finally {
      response.destroy();
    }
    await inspectPost(client, author, receipt, { text: post.text, submittedAt }, local);
    return { state: "confirmed", receipt, text: "LinkedIn returned the reviewed public member post." };
  } catch (error) {
    if (!receipt && error instanceof SocialFailure) return { state: error.state, text: error.message };
    if (!attempted) return { state: "rejected", text: "LinkedIn member or read permission could not be verified before sharing." };
    return {
      state: "uncertain", ...(receipt ? { receipt } : {}),
      text: "Inspect the member's post history before any further action. No automatic retry.",
    };
  }
}

async function analytics(client: Client, receipt: string): Promise<SocialMetrics> {
  const result: SocialMetrics = { views: null, likes: null, comments: null, shares: null };
  const type = receipt.startsWith("urn:li:share:") ? "share" : "ugc";
  const path = "/rest/memberCreatorPostAnalytics?q=entity&entity=(" + type + ":" + encodeURIComponent(receipt) + ")";
  for (const [field, name] of [["comments", "COMMENT"], ["shares", "RESHARE"]] as const) {
    let value: unknown;
    try {
      value = await client.get(path + "&queryType=" + name + "&aggregation=TOTAL");
    } catch (error) {
      if (error instanceof SocialFailure) break;
      throw error;
    }
    const page = exact(totals, value);
    const row = page.elements[0];
    if (page.paging?.total !== undefined && page.paging.total !== page.elements.length) throw new Error("Inconsistent totals");
    if (!row) continue;
    const target = row.targetEntity;
    const selected = typeof row.metricType === "string" ? row.metricType : row.metricType[metricKey];
    const bound = type === "share" ? "share" in target && target.share === receipt : "ugc" in target && target.ugc === receipt;
    if (!bound || selected !== name) throw new Error("Unrelated LinkedIn totals");
    result[field] = row.count;
  }
  return result;
}

export async function professionalPublication(input: unknown, transport?: SocialTransport, review?: ProfessionalReview) {
  try {
    const local = rehearsal(transport);
    const { accountId, receipt } = exact(lookup, input);
    memberCheck(accountId, local);
    const checked = exact(reviewed, review);
    commentary(checked.text);
    const client = connection(local);
    const owner = await verifyMember(client, accountId);
    await inspectPost(client, owner, receipt, checked, local);
    return { receipt, result: await analytics(client, receipt) };
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new Error("No verified LinkedIn member post and totals for this reviewed submission.", { cause:error });
  }
}
