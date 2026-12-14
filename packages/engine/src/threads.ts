// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { nodeId, numberId, rehearsal, sameId, SocialChallenge, SocialFailure } from "./social-network.ts";
import { SocialFlight } from "./social-flight.ts";
import type { SocialMetrics, SocialOutcome, SocialTransport } from "./social-types.ts";

const account = { channel: S.Literal("threads"), accountId: numberId };
const copy = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(1000));
const packet = S.Struct({ ...account, text: copy });
const lookup = S.Struct({ ...account, receipt: S.NonEmptyString.check(S.isMaxLength(80)) });
const reviewSchema = S.Struct({
  text: copy, submittedAt: S.Int.check(S.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
});
type Review = typeof reviewSchema.Type;
const bearer = S.String.check(S.isMaxLength(8192), S.isPattern(/^[A-Za-z0-9._~+/-]+=*$/));
const container = S.Struct({
  id: numberId, status: S.Literals(["FINISHED", "IN_PROGRESS", "PUBLISHED", "ERROR", "EXPIRED"]),
});
const media = {
  id: numberId, owner: nodeId, media_type: S.Literal("TEXT_POST"),
  timestamp: S.String.check(S.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]00:?00)$/)),
};
const post = S.Struct({ ...media, text: copy });
const replay = S.Struct({ ...media, rehearsal_text_sha256: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)) });
const localPost = S.Union([post, replay]);
const count = S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const insights = S.Struct({ data: S.Array(S.Struct({
  name: S.Literals(["views", "likes", "replies", "shares"]), period: S.Literal("lifetime"),
  id: S.optionalKey(S.NonEmptyString), values: S.optionalKey(S.Array(S.Struct({ value: S.NullOr(count) }))),
})) });
const official = "https://graph.threads.com";
const maxBytes = 262144;

export const threadsExample = Object.freeze({
  channel: "threads", accountId: "105", text: "Our community workshop opens on Saturday. The schedule is now available.",
} satisfies typeof packet.Type);

function checkAccount(accountId: string, local?: string) {
  if (local !== undefined && local !== "local") rehearsal({ origin: local });
  if (local === undefined && accountId === threadsExample.accountId) {
    throw new SocialFailure("rejected", "Example accounts are for rehearsal only.");
  }
}

function checkText(text: string) {
  const normalized = text.normalize("NFKC");
  const lines = normalized.split("\n").map(line => line.trim().toLowerCase()).filter(Boolean);
  if (Array.from(text).length > 500 || /[@#\p{Cs}\p{Cc}\p{Cf}]/u.test(normalized.replaceAll("\n", "").replaceAll("\u200d", "")) ||
    !normalized.replaceAll("\u200d", "").trim() || new Set(lines).size !== lines.length ||
    (normalized.match(/(?:https?:\/\/(?:www\.)?|www\.)/gi)?.length ?? 0) > 1) {
    throw new SocialFailure("rejected", "Use one plain Threads post of up to 500 characters without tags, mentions or repeated promotion.");
  }
}

export function readThreads(input: unknown, local?: string): typeof packet.Type {
  try {
    const data = S.decodeUnknownSync(packet, { onExcessProperty: "error" })(input);
    checkAccount(data.accountId, local);
    checkText(data.text);
    return data;
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new SocialFailure("rejected", "Expected one Threads account ID and reviewed text.");
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
    Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new Error("Invalid Threads response");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Oversize Threads response");
    }
    parts.push(chunk.value);
  }
  const source = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts));
  const data: unknown = JSON.parse(source);
  if (!data || typeof data !== "object" || "error" in data || "errors" in data || "success" in data) {
    throw new Error("Threads provider error");
  }
  return data;
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
function connect(local?: string, flight?:SocialFlight) {
  const origin = local ?? official;
  const token = local ? "rehearsal-threads" : process.env.AUTOGTM_SOCIAL_THREADS_TOKEN;
  if (!S.is(bearer)(token)) throw new SocialFailure("takeover", "Configure the Threads user access token.");
  const signal = AbortSignal.timeout(local ? 3000 : 30000);
  async function request<T>(schema: S.Decoder<T>, path: string, form?: Record<string, string>) {
    const target = origin + "/v1.0/" + path;
    const url = new URL(target);
    if (url.origin !== origin || url.href !== target || !url.pathname.startsWith("/v1.0/") || url.username || url.password || url.hash) {
      throw new Error("Unapproved Threads endpoint");
    }
    const headers = new Headers({ authorization: "Bearer " + token, accept: "application/json" });
    const options: RequestInit & { duplex?: "half" } = {
      method: form ? "POST" : "GET", redirect: "error", credentials: "omit", cache: "no-store", signal, headers,
    };
    if (form) {
      const encoded = new Blob([new URLSearchParams(form).toString()]);
      headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
      headers.set("content-length", String(encoded.size));
      options.duplex = "half";
      options.body = encoded.stream();
    }
    const start = () => fetch(url, options);
    const response = await (form ? SocialFlight.write(local,flight,start) : start());
    const status = response.status;
    if (response.redirected || response.url !== target || (status !== 200 && !(form && status === 201))) {
      await response.body?.cancel();
      if (status === 401 || status === 403) throw new SocialChallenge(flight);
      if ([400, 404, 405, 410, 413, 415, 422, 429].includes(status)) {
        throw new SocialFailure("rejected", "Threads refused the request.");
      }
      throw new Error("Unexpected Threads response");
    }
    const data = await readJson(response);
    return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(data);
  }
  async function verify(accountId: string) {
    const current = await request(nodeId, "me?fields=id");
    if (current.id !== accountId) throw new SocialFailure("takeover", "Threads identity differs from the reviewed account.");
  }
  async function status(id: string) {
    const result = await request(container, id + "?fields=id,status");
    sameId(id, result.id);
    return result.status;
  }
  async function audit(accountId: string, id: string, review: Review) {
    const path = id + "?fields=id,owner,text,media_type,timestamp";
    const result = local ? await request(localPost, path) : await request(post, path);
    sameId(id, result.id);
    sameId(accountId, result.owner.id);
    const exact = "text" in result ? result.text === review.text :
      result.rehearsal_text_sha256 === createHash("sha256").update(review.text).digest("hex");
    const time = Date.parse(result.timestamp);
    if (!exact || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== result.timestamp.slice(0, 19) ||
      time < review.submittedAt - 60_000 || time > Math.min(Date.now() + 60_000, review.submittedAt + 86_400_000)) {
      throw new Error("Threads post differs from the reviewed submission");
    }
  }
  async function measure(id: string): Promise<SocialMetrics> {
    const result: SocialMetrics = { views: null, likes: null, comments: null, shares: null };
    try {
      const raw = await request(S.Unknown, id + "/insights?metric=views,likes,replies,shares");
      const { data } = S.decodeUnknownSync(insights)(raw);
      const seen = new Set<string>();
      for (const row of data) {
        if (seen.has(row.name) || (row.id !== undefined && row.id !== id + "/insights/" + row.name + "/lifetime")) {
          throw new Error("Conflicting Threads insights");
        }
        seen.add(row.name);
        if (row.values?.length === 1) result[row.name === "replies" ? "comments" : row.name] = row.values[0].value;
      }
      return result;
    } catch {
      return { views: null, likes: null, comments: null, shares: null };
    }
  }
  return { request, verify, status, audit, measure };
}

export async function publishThreads(input: unknown, transport?: SocialTransport, flight?:SocialFlight): Promise<SocialOutcome> {
  const pending: { receipt?: string } = {};
  let attempted = false;
  try {
    const local = rehearsal(transport);
    const { accountId, text } = readThreads(input, local);
    SocialFlight.require(local,flight);
    const client = connect(local,flight);
    await client.verify(accountId);
    const submittedAt = Date.now();
    attempted = true;
    const draft = await client.request(nodeId, accountId + "/threads", { media_type: "TEXT", text });
    if (draft.id === accountId) throw new Error("Invalid Threads container ID");
    pending.receipt = "container:" + draft.id;
    const status = await client.status(draft.id);
    if (status === "ERROR" || status === "EXPIRED") {
      return { state: "rejected", ...pending, text: "Threads processing failed or expired. Review the container." };
    }
    if (status !== "FINISHED") {
      return { state: "takeover", ...pending, text: "Check the Threads container with an operator. No publication attempted." };
    }
    await client.verify(accountId);
    const published = await client.request(nodeId, accountId + "/threads_publish", { creation_id: draft.id });
    if (published.id === draft.id || published.id === accountId) throw new Error("Invalid Threads media ID");
    pending.receipt += ":media:" + published.id;
    try {
      await client.audit(accountId, published.id, { text, submittedAt });
    } catch {
      return { state: "uncertain", ...pending, text: "Recheck the exact Threads media ID before confirming publication." };
    }
    return { state: "confirmed", receipt: published.id, text: "Threads confirmed the reviewed text post." };
  } catch (error) {
    if (error instanceof SocialFailure) return { state: error.state, text: error.message, ...pending };
    if (!attempted) return { state: "rejected", text: "Threads account or request verification failed before submission." };
    return { state: "uncertain", ...pending, text: "Missing a reliable Threads acknowledgement. Reconcile without resubmitting." };
  }
}

export async function threadsPublication(
  input: unknown, transport: SocialTransport | undefined, review: Review,
): Promise<{ receipt: string; result: SocialMetrics }> {
  try {
    const local = rehearsal(transport);
    const { accountId, receipt } = S.decodeUnknownSync(lookup, { onExcessProperty: "error" })(input);
    const expected = S.decodeUnknownSync(reviewSchema, { onExcessProperty: "error" })(review);
    checkAccount(accountId, local);
    checkText(expected.text);
    const pair = /^container:([1-9]\d{0,29})(?::media:([1-9]\d{0,29}))?$/.exec(receipt);
    const id = pair ? pair[2] : S.decodeUnknownSync(numberId)(receipt);
    if (pair?.[1] === accountId || id === accountId || (pair && pair[1] === id)) throw new Error("Invalid Threads receipt");
    const client = connect(local);
    await client.verify(accountId);
    if (pair && (await client.status(pair[1]) !== "PUBLISHED" || !id)) {
      throw new SocialFailure("takeover", "A Threads container alone cannot confirm publication. Check the exact published media ID.");
    }
    await client.audit(accountId, id, expected);
    return { receipt: id, result: await client.measure(id) };
  } catch (error) {
    if (error instanceof SocialFailure) throw error;
    throw new Error("No verified Threads publication for this account, receipt and review.", { cause:error });
  }
}
