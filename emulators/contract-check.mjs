// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";

const json = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const host = "127.0.0.1";
const text = value => typeof value === "string" && value.trim().length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const numberId = value => text(value) && /^[1-9]\d{0,29}$/.test(value);
const sample = "The studio will host an open workshop this Saturday.";
class Mismatch extends Error {}
function requireThat(value, reason) {
  if (!value) throw new Mismatch(reason);
}

async function start() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, "listening");
  const {port} = socket.address();
  await new Promise(resolve => socket.close(resolve));
  process.env.PORT = String(port);
  await import("./service.mjs");
  process.send(port);
}

async function managed(name, run) {
  const child = fork(import.meta.filename, [name], {
    env: {}, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const closed = once(child, "close");
  try {
    const [port] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(20000) }), closed.then(() => []),
    ]);
    requireThat(Number.isInteger(port) && port >= 1024 && port <= 65535, "service launch failed");
    await run(port);
  } finally {
    if (child.connected) child.disconnect();
    const limit = AbortSignal.timeout(3000);
    const stop = () => child.kill("SIGKILL");
    limit.addEventListener("abort", stop, {once: true});
    try {
      const [code] = await closed;
      requireThat(code === 0, "service launch or shutdown failed");
    } finally {
      limit.removeEventListener("abort", stop);
    }
  }
}

async function exchange(port, path, { as, headers, body, status = 200, format = "json" }) {
  requireThat(/^\/[^/\\\s]/.test(path) && !/[\r\n#\\]/.test(path), "invalid local route");
  const form = body instanceof URLSearchParams;
  const binary = Buffer.isBuffer(body);
  const data = binary ? body : form ? body.toString() : JSON.stringify(body);
  const type = binary ? "application/octet-stream" : form ? "application/x-www-form-urlencoded" : "application/json";
  const response = await new Promise((resolve, reject) => {
    const req = request({
      host, port, path, agent: false, signal: AbortSignal.timeout(5000), method: data ? "POST" : "GET",
      headers: {
        ...headers, ...(as && { authorization: "Bearer rehearsal-" + as }),
        ...(data && { "content-length": Buffer.byteLength(data), "content-type": type }),
      },
    }, resolve);
    req.on("error", reject);
    req.end(data);
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    requireThat((size += chunk.length) <= 1048576, "response limit");
    chunks.push(chunk);
  }
  requireThat(response.complete && [status].flat().includes(response.statusCode), "unexpected HTTP " + response.statusCode);
  if (format === "headers") return response.headersDistinct;
  const media = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  requireThat(media === (format === "html" ? "text/html" : "application/json"), "incorrect media type");
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  return format === "html" ? raw : JSON.parse(raw);
}

// spec/engine/index.md, "Story: Discover open roles on a public job board"
async function boards(call, report) {
  const { validateBoardReplay } = await import("./board-parity.mjs");
  const { diffShapes, extractShape } = await import("vibestack/emulate");
  const options = { stripVolatileKeys: false };
  report.replayed = [];
  for (const [provider, path] of [
    ["greenhouse", "/v1/boards/open/jobs?content=true"],
    ["lever", "/v0/postings/example?mode=json&skip=0&limit=2"],
    ["ashbyhq", "/posting-api/job-board/example"],
  ]) {
    const capture = validateBoardReplay(provider, json("./captures/" + provider + "/public-jobs.json"));
    const response = await call(path);
    const rows = provider === "lever" ? response : response.jobs;
    requireThat(Array.isArray(rows) && rows.length && rows.every(job => text(job.text ?? job.title)), provider + " job list");
    const shape = extractShape(response, options);
    const diff = diffShapes(capture.shape.body, shape, options);
    report.replayed.push({ provider, capturedAt: capture.capturedAt, compared: "Vibestack JSON structure", match: diff.ok });
    requireThat(diff.ok, provider + " response shape drift");
  }
  const page = skip => call("/v0/postings/paged?mode=json&skip=" + skip + "&limit=2");
  const first = await page(0), next = await page(2);
  requireThat(first.length === 2 && next.length === 2 && new Set([...first,...next].map(job => job.id)).size === 4, "Lever page overlap");
  await call("/v1/boards/open/jobs?content=true", {body: {}, status: 405});
}

// spec/engine/index.md, "Story: Enrich a selected professional through Apollo"
async function apollo(call) {
  const path = "/api/v1/people/match";
  const search = await call("/api/v1/mixed_people/api_search", {
    body: { person_titles: ["Founder"], page: 1, per_page: 1 }, headers: { "cache-control": "no-cache" },
  });
  const person = search.people[0];
  requireThat(count(search.total_entries) && search.total_entries >= 1 && search.people.length === 1 &&
    [person.id, person.title, person.first_name, person.last_name_obfuscated, person.organization.name].every(text) &&
    typeof person.has_email === "boolean" && !("email" in person || "phone_numbers" in person), "redacted people search");
  const body = { id: person.id, reveal_personal_emails: false, reveal_phone_number: false, run_waterfall_email: false, run_waterfall_phone: false };
  await call(path, {body: {...body, reveal_personal_emails: true}, status: 422});
  await call("/__control/fault", {body: {method: "POST", path, status: 429, remaining: 1}});
  await call(path, {body, status: 429});
  const state = async () => (await call("/__control/state")).state;
  requireThat((await state()).credits === 0, "charged a refused match");
  const match = await call(path, {body});
  requireThat(match.person.id === person.id && match.person.match_confidence === "high" && text(match.request_id_str) &&
    match.person.organization.name === person.organization.name && !match.person.personal_emails, "selected professional match");
  const ledger = await state();
  requireThat(ledger.credits === 1 && ledger.receipts.length === 1 && ledger.receipts[0].request_id_str === match.request_id_str,
    "synthetic credit attribution");
}

// spec/engine/index.md, "Story: Review one exact action before release"
async function mail(call) {
  const base = "/gmail/v1/users/me/";
  const mailbox = (path, options) => call(base + path, {as: "gmail", ...options});
  async function totals(messages, threads) {
    const profile = await mailbox("profile");
    call.omissions("profile", profile, ["messagesTotal", "threadsTotal", "historyId"]);
    requireThat(profile.emailAddress === "studio@field-notes.example" && numberId(profile.historyId) &&
      profile.messagesTotal === messages && profile.threadsTotal === threads, "mailbox totals or history ID");
    return BigInt(profile.historyId);
  }
  const initial = await totals(0, 0);
  const selected = await mailbox("profile?fields=emailAddress");
  requireThat(selected.emailAddress === "studio@field-notes.example" && Object.keys(selected).length === 1, "profile projection");
  const messageId = "<contract@field-notes.example>";
  const raw = Buffer.from([
    "From: studio@field-notes.example", "To: guest@venue.example", "Date: Sun, 13 Dec 2026 10:00:00 +0000",
    "Subject: Open workshop", "Message-ID: " + messageId, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "", Buffer.from(sample).toString("base64"),
  ].join("\r\n")).toString("base64url");
  const draft = await mailbox("drafts", {body: {message: {raw}}});
  requireThat(text(draft.id) && text(draft.message.id) && draft.message.labelIds.includes("DRAFT"), "draft resource");
  const draftHistory = await totals(1, 1);
  requireThat(draftHistory > initial, "draft history");
  await mailbox("messages/send", {body: {raw}, status: 404});
  requireThat(await totals(1, 1) === draftHistory, "refused send changed history");
  const sent = await mailbox("messages/send", {as: "gmail-send", body: {raw}});
  requireThat(text(sent.id) && text(sent.threadId) && sent.id !== draft.message.id && sent.labelIds.includes("SENT"), "Sent resource");
  requireThat(await totals(2, 2) > draftHistory, "Sent history");
  const full = await mailbox("messages/" + encodeURIComponent(sent.id) + "?format=full");
  requireThat(full.id === sent.id && full.threadId === sent.threadId && full.payload.mimeType === "text/plain" &&
    Buffer.from(full.payload.body.data, "base64url").toString("utf8") === sample, "Sent message body");
  const thread = await mailbox("threads/" + encodeURIComponent(sent.threadId) + "?format=metadata");
  const msg = thread.messages[0];
  requireThat(thread.id === sent.threadId && msg.threadId === thread.id && msg.id === sent.id && !msg.payload.body &&
    msg.payload.headers.some(h => h.name.toLowerCase() === "message-id" && h.value === messageId), "Sent thread metadata");
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
async function community(call) {
  const channel = "youtube", receipt = "workshop123";
  const api = (path, options) => call("/youtube/v3/" + path, {as: channel, ...options});
  await call("/__control/seed", {as: channel, body: {channel, receipt}});
  const route = "commentThreads?part=snippet&videoId=" + receipt + "&order=time&textFormat=plainText&maxResults=";
  const list = async (limit = 10, token = "") => {
    const feed = await api(route + limit + (token ? "&pageToken=" + encodeURIComponent(token) : ""));
    call.omissions("commentThreads", feed, ["kind", "etag", "pageInfo"]);
    requireThat(feed.kind === "youtube#commentThreadListResponse" && text(feed.etag) && Array.isArray(feed.items) &&
      feed.items.length <= limit && feed.pageInfo.totalResults === feed.items.length &&
      feed.pageInfo.resultsPerPage === feed.items.length, "YouTube page metadata");
    return feed;
  };
  const feed = await list();
  requireThat(feed.items.length === 2 && !feed.nextPageToken && (await list()).etag === feed.etag, "stable YouTube list");
  const first = await list(1);
  requireThat(text(first.nextPageToken) && first.items[0].id === feed.items[0].id, "YouTube first page");
  const next = await list(1, first.nextPageToken);
  requireThat(!next.nextPageToken && next.items[0].id === feed.items[1].id && next.items[0].id !== first.items[0].id,
    "YouTube continuation");
  await api(route + "2&pageToken=" + encodeURIComponent(first.nextPageToken), {status: 400});
  const [question, stop] = feed.items.map(row => row.snippet);
  const comment = question.topLevelComment;
  requireThat(question.videoId === receipt && question.canReply === true && text(comment.id) && count(question.totalReplyCount) &&
    stop.topLevelComment.snippet.textDisplay === "STOP" && stop.canReply === false, "fixture thread selection");
  const body = {snippet: {parentId: comment.id, textOriginal: "Doors open at 10."}};
  const result = await api("comments?part=snippet", {body});
  requireThat(text(result.id) && result.snippet.parentId === comment.id && result.snippet.textOriginal === body.snippet.textOriginal,
    "reply parent");
  await api("comments?part=snippet", {body, status: 400});
  const after = await list();
  requireThat(after.etag !== feed.etag && after.items.find(row => row.snippet.topLevelComment.id === comment.id)?.snippet.totalReplyCount === question.totalReplyCount + 1 &&
    after.items.find(row => row.snippet.topLevelComment.id === stop.topLevelComment.id)?.snippet.totalReplyCount === 0, "one threaded reply");
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
async function social(call) {
  const x = (path, options) => call("/2/" + path, {as: "x", ...options});
  const me = (await x("users/me")).data;
  requireThat(numberId(me.id), "X owner");
  call.omissions("X user", me, ["name", "username"]);
  const profile = (await x("users/me?user.fields=protected")).data;
  requireThat(text(me.name) && text(me.username) && me.name === profile.name && me.username === profile.username &&
    profile.id === me.id && profile.protected === false, "X identity defaults");
  const copy = "Rehearsal gallery class 72.";
  const post = (await x("tweets", {body: {text: copy}, status: 201})).data;
  requireThat(numberId(post.id) && post.text === copy, "X receipt");
  const unedited = row => Array.isArray(row.edit_history_tweet_ids) && row.edit_history_tweet_ids.length === 1 &&
    row.edit_history_tweet_ids[0] === post.id;
  const defaults = (await x("tweets/" + post.id)).data;
  requireThat(defaults.id === post.id && defaults.text === copy && unedited(defaults), "X default lookup");
  const read = (await x("tweets/" + post.id + "?tweet.fields=author_id,public_metrics")).data;
  call.omissions("X post", read, ["text", "edit_history_tweet_ids"]);
  requireThat(read.id === post.id && read.author_id === me.id && read.text === copy && unedited(read) &&
    ["like_count", "retweet_count", "reply_count", "impression_count"].every(key => count(read.public_metrics[key])), "X owner and metrics");
  const ig = (path, options) => call("/v27.0/" + path, {as: "instagram", ...options});
  const owner = (await ig("me?fields=instagram_business_account")).instagram_business_account.id;
  requireThat(numberId(owner), "Instagram account");
  const stage = await ig(owner + "/media", {body: {image_url: "https://media.example/workshop.jpg", caption: sample}});
  requireThat(numberId(stage.id), "Instagram container");
  const ready = await ig(stage.id + "?fields=status_code");
  requireThat(ready.id === stage.id && ready.status_code === "FINISHED", "Instagram readiness");
  const published = await ig(owner + "/media_publish", {body: {creation_id: stage.id}});
  requireThat(numberId(published.id) && published.id !== stage.id, "Instagram media ID");
  const media = await ig(published.id + "?fields=id,owner");
  requireThat(media.id === published.id && media.owner.id === owner, "Instagram media owner");
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
async function professional(call) {
  const api = (path, options) => call(path, {
    as: "linkedin", headers: {"x-restli-protocol-version": "2.0.0", "linkedin-version": "202611"}, ...options,
  });
  const account = await api("/v2/me?projection=(id)");
  requireThat(text(account.id), "LinkedIn identity");
  const author = "urn:li:person:" + account.id;
  const body = {author, commentary: sample, lifecycleState: "PUBLISHED", visibility: "PUBLIC", isReshareDisabledByAuthor: false,
    distribution: {feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: []}};
  const headers = await api("/rest/posts", {body, status: 201, format: "headers"});
  const ids = headers["x-restli-id"];
  requireThat(ids?.length === 1, "one LinkedIn receipt header");
  const id = decodeURIComponent(ids[0]);
  requireThat(/^urn:li:(share|ugcPost):[1-9]\d+$/.test(id), "LinkedIn receipt URN");
  const post = await api("/rest/posts/" + encodeURIComponent(id) + "?viewContext=READER");
  requireThat(post.id === id && post.author === author && post.commentary === sample && post.lifecycleState === "PUBLISHED" &&
    post.visibility === "PUBLIC", "LinkedIn published version");
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
async function threads(call) {
  const api = (path, form, status = 200) => call("/v1.0/" + path, {as: "threads", status, body: form && new URLSearchParams(form)});
  const owner = (await api("me?fields=id")).id;
  requireThat(numberId(owner), "Threads owner");
  const stage = await api(owner + "/threads", {media_type: "TEXT", text: sample});
  requireThat(numberId(stage.id), "Threads container");
  const status = () => api(stage.id + "?fields=id,status");
  const ready = await status();
  requireThat(ready.id === stage.id && ready.status === "FINISHED", "Threads readiness");
  const published = await api(owner + "/threads_publish", {creation_id: stage.id});
  requireThat(numberId(published.id) && published.id !== stage.id && (await status()).status === "PUBLISHED", "Threads publication");
  const post = await api(published.id + "?fields=id,owner,text,media_type,timestamp");
  requireThat(post.id === published.id && post.owner.id === owner && post.text === sample && post.media_type === "TEXT_POST" &&
    Number.isFinite(Date.parse(post.timestamp)), "Threads readback");
  await api(owner + "/threads_publish", {creation_id: stage.id}, 400);
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
async function pinterest(call) {
  const api = (path, options) => call("/v5/" + path, {as: "pinterest", ...options});
  const user = await api("user_account");
  const board = await api("boards/501");
  requireThat(numberId(user.id) && text(user.username) && board.id === "501" && board.owner.username === user.username &&
    board.privacy === "PUBLIC" && board.is_ads_only === false, "Pinterest public board");
  const body = {
    board_id: board.id, title: "Rehearsal black sample", alt_text: "Black sample square",
    description: "Rehearsal studio workshop 17.", link: "https://studio.example/",
    media_source: {source_type: "image_base64", content_type: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="},
  };
  const created = await api("pins", {body, status: [200,201]});
  requireThat(numberId(created.id), "Pin ID");
  const pin = await api("pins/" + created.id);
  requireThat(pin.id === created.id && pin.board_id === board.id && pin.board_owner.username === user.username &&
    pin.is_owner === true && pin.media.media_type === "image", "Pin board and media linkage");
  const fields = ["title", "alt_text", "description", "link"];
  call.omissions("Pin", pin, fields);
  requireThat(fields.every(key => pin[key] === body[key]) && !("media_source" in pin), "Pin content mismatch");
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
async function pageReels(call) {
  const graph = (path, form, status = 200) => call("/v27.0/" + path, {
    as: "page-reels", body: form && new URLSearchParams(form), status,
  });
  const instance = async () => (await call("/health", {format: "headers"}))["x-autogtm-instance"];
  const first = await instance();
  requireThat(first?.length === 1 && /^[a-f0-9]{32}$/.test(first[0]), "Page Reels instance");
  const page = await graph("me?fields=id,category");
  requireThat(numberId(page.id) && text(page.category), "Page identity");
  const start = await graph("me/video_reels", {upload_phase: "start"});
  const id = start.video_id;
  const upload = "/video-upload/v27.0/" + id;
  requireThat(numberId(id) && id !== page.id && start.upload_url === call.origin + upload, "Page Reel upload address");
  const bytes = Buffer.from("000000186674797069736f6d0000020069736f6d69736f32", "hex");
  const headers = {offset: "0", file_size: String(bytes.length)};
  await call(upload, {as: "page-reels", body: bytes, headers, status: 401});
  const accepted = await call(upload, {body: bytes, headers: {...headers, authorization: "OAuth rehearsal-page-reels"}});
  requireThat(accepted.success === true, "Page Reel binary upload");
  const path = id + "?fields=status,created_time,from,id,description";
  await graph(path, undefined, 404);
  const description = "Café & studio + workshop.";
  const finish = await graph("me/video_reels", {upload_phase: "finish", video_state: "PUBLISHED", video_id: id, description});
  requireThat(finish.success === true, "Page Reel acknowledgement");
  const item = await graph(path);
  const phase = item.status.publishing_phase;
  requireThat(item.id === id && item.from.id === page.id && item.description === description && Number.isFinite(Date.parse(item.created_time)) &&
    item.status.video_status === "ready" && phase.status === "complete" && phase.publish_status === "published" &&
    item.rehearsal_video_sha256 === createHash("sha256").update(bytes).digest("hex"), "Page Reel publication and local digest");
  const name = "blue_reels_play_count";
  const {data} = await graph(id + "/video_insights?metric=" + name);
  const row = data[0];
  requireThat(Array.isArray(data) && data.length === 1 && row.id === id + "/video_insights/" + name + "/lifetime" &&
    row.name === name && row.period === "lifetime" && Array.isArray(row.values) && row.values.length === 1 &&
    count(row.values[0].value), "Page Reel lifetime plays");
  const last = await instance();
  requireThat(last?.length === 1 && last[0] === first[0], "Page Reel instance changed");
}

// spec/engine/index.md, "Story: Rehearse channel actions in the browser"
async function marketing(call) {
  const submit = (route, fields, status = 200) => call("/action/" + route, {format: "html", status,
    body: new URLSearchParams({productId: "demo", accountId: "operator", target: "studio.example", subject: "Workshop",
      body: sample, amountCents: "0", scenario: "silent", ...fields})});
  const ad = {id: "demo-ad", amountCents: "125", scenario: "timeout"};
  const lost = await submit("google-ads/ad", ad).then(() => false, err => err.code === "ECONNRESET");
  requireThat(lost, "expected lost acknowledgement");
  const state = async () => (await call("/__control/state")).state;
  requireThat((await state()).spentCents === 125, "accepted ad after lost acknowledgement");
  const replay = await submit("google-ads/ad", ad);
  requireThat(replay.includes('data-replayed="true"') && replay.includes('data-state="confirmed"'), "idempotent receipt replay");
  await submit("google-ads/ad", {...ad, amountCents: "250"}, 409);
  await submit("email/message", {id: "demo-stop", scenario: "stop"});
  await submit("email/message", {id: "demo-follow"}, 403);
  await submit("craigslist/message", {id: "demo-prohibited"}, 422);
  const totals = await state();
  requireThat(totals.deliveries === 2 && totals.spentCents === 125 && totals.replies === 1, "duplicate charge or ignored opt-out");
}

const probes = { boards, apollo, mail, community, social, professional, threads, pinterest, "page-reels": pageReels, marketing };

async function check(name, probe, entry) {
  const report = {service: name, pass: false, calls: 0, omittedFields: []};
  try {
    requireThat(entry?.kind === "http" && entry.provider === "vibestack-custom" && entry.healthPath === "/health" &&
      entry.startCommand === "node emulators/service.mjs " + name && Number.isInteger(entry.port) &&
      entry.port >= 1024 && entry.port <= 65535, "unexpected registry entry");
    if (name === "page-reels") requireThat(entry.baseUrlEnv === "PAGE_REELS_BASE_URL", "Page Reels routing");
    await managed(name, async port => {
      const call = (path, options = {}) => {
        report.calls++;
        return exchange(port, path, options);
      };
      call.origin = "http://" + host + ":" + port;
      call.omissions = (resource, value, fields) => {
        for (const key of fields) if (!(key in value)) report.omittedFields.push(resource + "." + key);
      };
      const health = await call("/health");
      const identity = {marketing: "autogtm-rehearsal", pinterest: "pins"}[name] ?? name;
      requireThat(health.service === identity, "service identity");
      const protectedRoute = {
        mail: "/gmail/v1/users/me/profile", community: "/youtube/v3/commentThreads", social: "/2/users/me",
        professional: "/v2/me?projection=(id)", threads: "/v1.0/me?fields=id", pinterest: "/v5/user_account",
        "page-reels": "/v27.0/me?fields=id,category",
      }[name];
      if (protectedRoute) await call(protectedRoute, {status: 401});
      await probe(call, report);
    });
    requireThat(report.omittedFields.length === 0, "required fields omitted");
    report.pass = true;
  } catch (error) {
    report.error = error instanceof Mismatch ? error.message : "service unavailable or invalid response";
  }
  return report;
}

async function main() {
  const {entries} = json("./manifest.json");
  const contracts = json("./contracts.json");
  const services = entries.filter(entry => entry.startCommand);
  const names = Object.keys(probes).sort();
  const registered = services.map(entry => entry.service).sort();
  const declared = Object.keys(contracts.services).sort();
  const complete = new Set(services.map(row => row.port)).size === services.length &&
    [declared, registered].every(list => JSON.stringify(list) === JSON.stringify(names)) &&
    names.every(name => name === "marketing" || contracts.services[name]?.sources?.length > 0);
  const results = [];
  for (const [name, probe] of Object.entries(probes)) {
    const { minimum, localOnly } = contracts.services[name] ?? {};
    results.push({...await check(name, probe, services.find(row => row.service === name)), minimum, localOnly});
  }
  const pass = complete && results.every(row => row.pass);
  const summary = {
    pass, scope: contracts.scope, reviewed: contracts.reviewed, sources: "emulators/contracts.json",
    transport: "IPv4 loopback", registryUpdated: false, registryMatchesPlan: complete, results,
  };
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  if (!pass) process.exitCode = 1;
}

if (import.meta.main) {
  if (process.send && Object.hasOwn(probes, process.argv[2])) {
    process.once("disconnect", () => process.kill(process.pid, "SIGTERM"));
    await start();
  } else if (process.argv.length === 2) {
    try { await main(); } catch {
      process.stdout.write(JSON.stringify({pass: false, error: "Unable to read the local registry or contract plan"}) + "\n");
      process.exitCode = 1;
    }
  } else throw new Error("Usage: node emulators/contract-check.mjs");
}
