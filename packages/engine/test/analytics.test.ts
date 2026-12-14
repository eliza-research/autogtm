// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect, onTestFinished, test, vi } from "vitest";
import { analyticsCommand, analyticsReport, startCollector } from "../src/analytics.ts";
import { draftMail } from "../src/correspondence.ts";
import { deliver } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";

const origin = "https://studio.example";
const destination = origin + "/trial";
const agent = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15";
const issue = { operation:"issue", campaign:"walks", consent:true, evidence:"opt-in record 72" };
const email = { ...issue, actionId:"invite", contactId:"mira", destination };
const brief = {
  id:"walk", name:"Walk", url:origin, description:"A pilot walk", audience:"Venues",
  markets:["New York"], goals:["One meeting"], channels:["email"],
  audiences:["walks","pilots"].map((campaign, i) => ({
    id:"segment-" + String(i), campaign, audience:"Venues", hypothesis:"Looks promising", channels:["email"], successMetric:"signup",
  })),
};
const proposal = {
  id:"invite", accountId:"studio", channel:"email", kind:"message", contactId:"mira", campaign:"walks",
  source:origin + "/pilot", subject:"The pilot you requested",
  body:"Here is <the outline> & details.\n" + destination + "\n100 Example Plaza\nReply STOP to opt out.",
};
const account = {
  id:"studio", channel:"email", sender:"pilot@studio.example", postalAddress:"100 Example Plaza",
  dailyCap:5, warmupDay:3, risk:0, linkFree:false, suspended:false,
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-signals-"));
  const w = new Workspace(":memory:");
  onTestFinished(() => {
    w.close();
    rmSync(dir, { recursive:true, force:true });
    vi.unstubAllEnvs();
  });
  w.create({ brief });
  const tables = w.tables("walk");
  const run = (command:string, value:unknown) => w.run("walk", command, value);
  const analytics = (value:unknown) => analyticsCommand(w, "walk", value);
  const report = () => analyticsReport(tables, "walk");
  run("account", account);
  const contact = {
    id:"mira", name:"Mira", company:"Market", segment:"segment-0", role:"buyer",
    profiles:{ email:"mira@market.example" }, sources:["https://market.example/team"],
    timeZone:"America/New_York", basis:"consent", permission:"Requested a pilot",
    minor:false, banned:false, fit:{ audience:true, market:true, stage:true, size:true },
  };
  run("contact", contact);
  run("contact", { ...contact, id:"other", profiles:{ email:"neighbor@market.example" } });
  async function serve(config:unknown = {}) {
    const server = await startCollector(w, "walk", config);
    onTestFinished(server.close);
    return server.origin;
  }
  function prepare() {
    const binding = analytics(email);
    if (!("tracking" in binding)) throw new Error("Missing mail measurement binding");
    const { tracking } = binding;
    run("draft", { ...proposal, tracking });
    const { fingerprint } = tables.actions.get("invite");
    run("approve", { id:"invite", fingerprint, reviewer:"Editor" });
    const path = join(dir, "review.eml");
    return { ...binding, path, render:() => draftMail(w, "walk", { id:"invite", fingerprint, path, destination:"file" }) };
  }
  const confirm = () => run("reconcile", { id:"invite", outcome:"confirmed", evidence:"sent-42", reviewer:"Editor" });
  return { w, tables, run, analytics, report, prepare, serve, dir, confirm };
}

test("same-origin web events are consented, per page, scoped, revocable and never a confirmed outcome", async () => {
  const { w, run, analytics, report, serve } = setup();
  expect(() => analytics({ ...issue, consent:false })).toThrow();
  expect(() => analytics({ ...issue, campaign:"absent" })).toThrow();
  expect(() => analytics({ ...issue, expiresAt:w.now() })).toThrow();
  expect(() => analytics({ ...issue, destination })).toThrow();
  const web = analytics(issue);
  if (!("snippet" in web)) throw new Error("Missing web snippet");
  expect(web.snippet).toContain("autoGtmConsent !== true");
  expect(web.snippet).toContain("data-gtm-cta");
  expect(web.snippet).toContain("autogtm:conversion");
  expect(web.snippet).not.toMatch(/cookie|localStorage|document\.URL/i);
  const route = new URL(web.endpoint).pathname;
  const base = await serve();
  const view = randomUUID();
  const post = (event:string, options:Record<string,string> = {}, page = view, local = base) =>
    fetch(local + route + "/" + event + "/" + page, {
      method:"POST", headers:{ origin, "user-agent":agent, "x-autogtm-consent":"1", ...options },
    });
  expect((await post("page", { origin:"https://unrelated.example" })).status).toBe(404);
  expect((await post("page", { "x-autogtm-consent":"0" })).status).toBe(404);
  expect((await post("signup")).status).toBe(404);
  expect((await fetch(base + route + "/open.gif")).status).toBe(404);
  w.create({ brief:{ ...brief, id:"other" } });
  const other = await startCollector(w, "other", {});
  onTestFinished(other.close);
  expect((await post("page", {}, view, other.origin)).status).toBe(404);
  expect((await post("page", { "sec-gpc":"1" })).status).toBe(204);
  await post("page", { dnt:"1" });
  run("pause", { reason:"privacy review" });
  await post("page");
  run("resume", { reason:"ready" });
  expect(report().totals).toMatchObject({ rawHits:0, openBps:null, clickBps:null });
  await post("page", { "sec-purpose":"prefetch" });
  await post("page", { "x-forwarded-for":"17.5.3.2", "x-autogtm-client-host":"relay.icloud.com" });
  await post("page");
  await post("page", {}, randomUUID());
  await post("cta");
  await post("conversion");
  await post("conversion");
  const stats = report();
  expect(stats.campaigns[0]).toMatchObject({
    campaign:"walks", audience:"segment-0", rawHits:7, pageViews:2, ctaClicks:1, conversionSignals:1,
    filteredHits:1, duplicateHits:2, confirmedConversions:0,
  });
  expect(stats.campaigns[1]).toMatchObject({ campaign:"pilots", audience:"segment-1", rawHits:0 });
  expect(analytics({ operation:"report" })).toEqual(stats);
  expect(w.run("walk", "status")).toMatchObject({ analytics:stats, outcomes:[] });
  analytics({ operation:"revoke", id:web.id });
  await post("page", {}, randomUUID());
  expect(report()).toEqual(stats);
  const documents = JSON.stringify(w.store.db.prepare("SELECT * FROM documents").all());
  expect(documents).not.toContain(view);
  expect(documents).not.toContain(route.split("/").at(-1));
  expect(documents).not.toContain(issue.evidence);
});

test("a remounted tag measures each page for the first consented campaign only", { timeout:30_000 }, async () => {
  const { analytics, serve, report } = setup();
  const selected = analytics(issue);
  const other = analytics({ ...issue, campaign:"pilots" });
  if (!("snippet" in selected && "snippet" in other)) throw new Error("Missing web tags");
  const base = await serve();
  const browser = await chromium.launch({ headless:true });
  try {
    const page = await browser.newPage({ serviceWorkers:"block", userAgent:agent });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.href === destination) return route.fulfill({ contentType:"text/html", body:
        other.snippet + "<script>window.autoGtmConsent = true</script>" +
        selected.snippet + selected.snippet + other.snippet + "<button data-gtm-cta>Try it</button>" });
      if (url.origin !== origin || !url.pathname.startsWith("/gtm/")) return route.abort();
      return route.fulfill({ response:await route.fetch({ url:base + url.pathname }) });
    });
    for (const views of [1, 2]) {
      await page.goto(destination);
      await page.getByRole("button", { name:"Try it" }).click();
      await page.evaluate(() => {
        document.dispatchEvent(new Event("autogtm:conversion"));
        Reflect.set(window, "autoGtmConsent", false);
        document.dispatchEvent(new Event("autogtm:conversion"));
      });
      await page.waitForLoadState("networkidle");
      expect(report().campaigns).toMatchObject([
        { campaign:"walks", rawHits:views * 3, pageViews:views, ctaClicks:views, conversionSignals:views },
        { campaign:"pilots", rawHits:0 },
      ]);
    }
  } finally { await browser.close(); }
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("tracked mail stays bound to the approved bytes and counts only after a distinct delivery receipt", async () => {
  const { w, tables, prepare, run, confirm, serve, report, analytics } = setup();
  const binding = prepare();
  const { fingerprint } = tables.actions.get("invite");
  for (const intent of ["handoff", "rehearse"]) {
    await expect(deliver(w, "walk", { id:"invite", fingerprint, intent })).rejects.toThrow("mail-draft");
    expect(tables.actions.get("invite").state.phase).toBe("Approved");
  }
  const base = await serve();
  const url = base + new URL(binding.endpoint).pathname;
  const hit = (event:string, headers:Record<string,string> = {}) => fetch(url + "/" + event,
    { headers:{ "user-agent":agent, ...headers }, redirect:"manual" });
  expect(binding.tracking.token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  await binding.render();
  const mime = readFileSync(binding.path, "utf8");
  expect(mime).toContain("multipart/alternative");
  const parts = mime.split("Content-Transfer-Encoding: base64\r\n\r\n").slice(1)
    .map(part => Buffer.from(part.split("\r\n--")[0], "base64").toString("utf8"));
  expect(parts[0]).toBe(proposal.body.replaceAll("\n", "\r\n"));
  expect(parts[1]).toContain("&lt;the outline&gt; &amp; details.");
  expect(parts[1]).toContain('<a href="' + binding.endpoint + '/click">' + destination + "</a>");
  expect(parts[1]).toContain('<img src="' + binding.endpoint + '/open.gif"');
  await hit("open.gif");
  expect(report().totals).toMatchObject({ trackedDeliveries:0, rawHits:0, openBps:null });
  confirm();
  expect(report().totals).toMatchObject({ trackedDeliveries:1, openBps:0, clickBps:0 });
  const response = await hit("open.gif", { "user-agent":"Mozilla/5.0" });
  expect(response.headers.get("content-type")).toBe("image/gif");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(Buffer.from(await response.arrayBuffer()).subarray(0, 6).toString()).toBe("GIF89a");
  await hit("open.gif", { "user-agent":"AppleMail/16.0" });
  await hit("open.gif", { "user-agent":"GoogleImageProxy" });
  await hit("click", { "user-agent":"Proofpoint URL Scanner" });
  expect(report().totals).toMatchObject({ rawOpens:3, rawClicks:1, filteredHits:4, opens:0, clicks:0 });
  await hit("open.gif");
  await hit("open.gif");
  const click = await hit("click");
  expect(click.status).toBe(302);
  expect(click.headers.get("location")).toBe(destination);
  expect(click.headers.get("referrer-policy")).toBe("no-referrer");
  expect((await hit("click?next=https://other.example")).status).toBe(404);
  expect(report().totals).toMatchObject({
    rawHits:7, duplicateHits:1, opens:1, clicks:1, openBps:10000, clickBps:10000, confirmedConversions:0,
  });
  run("attribute", { id:"signup", actionId:"invite", event:"signup", evidence:"Verified signup" });
  expect(report().campaigns[0].confirmedConversions).toBe(1);
  run("stop", { contactId:"mira", reason:"Opted out" });
  await hit("open.gif");
  expect((await hit("click")).headers.get("location")).toBe(destination);
  expect(report().totals.rawHits).toBe(7);
  expect(JSON.stringify(analytics({ operation:"report" }))).not.toMatch(/mira|@|invite/i);
  run("forget", { id:"mira" });
  expect((await hit("open.gif")).status).toBe(404);
  expect(report().totals).toMatchObject({ trackedDeliveries:0, rawHits:0, openBps:null });
});

test("filter proxy IPs, verified host suffixes and scanner agents without discarding a genuine browser click", async () => {
  const { w, prepare, confirm, serve, dir, report, analytics, run } = setup();
  const key = randomUUID();
  vi.stubEnv("AUTOGTM_ANALYTICS_PROXY_KEY", key);
  const proxyCsv = join(dir, "ranges.csv");
  writeFileSync(proxyCsv, "cidr,country\n2001:db8:abcd::/48,ZZ\n");
  const base = await serve({ trustedProxy:true, proxyCsv, proxyCidrs:["192.0.2.0/24"], proxyHosts:["cache.example"], proxyAgents:["MailProbe"] });
  const binding = prepare();
  await binding.render();
  confirm();
  const url = base + new URL(binding.endpoint).pathname;
  const hit = (ip:string, extras:Record<string,string> = {}, event = "open.gif") => fetch(url + "/" + event, {
    redirect:"manual", headers:{ "user-agent":agent, "x-autogtm-proxy-key":key, "x-autogtm-client-ip":ip, ...extras },
  });
  expect((await hit("192.0.2.1", { "x-autogtm-proxy-key":"wrong" })).status).toBe(403);
  expect((await hit("unverified")).status).toBe(400);
  for (const ip of ["17.10.1.2","192.0.2.1","::ffff:192.0.2.1","2001:db8:abcd::ae"]) await hit(ip);
  await hit("203.0.113.2", { "x-autogtm-client-host":"image.cache.example" });
  await hit("203.0.113.2", { "x-autogtm-client-host":"relay.icloud.com" });
  await hit("203.0.113.2", { "user-agent":"MailProbe/2.0" });
  await hit("203.0.113.2", { purpose:"preview" });
  expect(report().totals).toMatchObject({
    rawHits:8, opens:0, filteredHits:8, exclusions:{ network:4, host:2, agent:1, preload:1 },
  });
  await hit("203.0.113.2", { "x-autogtm-client-host":"unrelatedcache.example" });
  await hit("17.10.1.2", { "x-autogtm-client-host":"relay.icloud.com" }, "click");
  expect(report().totals).toMatchObject({ clicks:1, opens:1, filteredHits:8 });
  const web = analytics(issue);
  if (!("snippet" in web)) throw new Error("Missing web snippet");
  const view = randomUUID();
  for (const event of ["page","cta"]) {
    await fetch(base + new URL(web.endpoint).pathname + "/" + event + "/" + view, {
      method:"POST", headers:{
        origin, "x-autogtm-consent":"1", "x-autogtm-proxy-key":key, "user-agent":agent,
        "x-autogtm-client-ip":"17.10.1.2", "x-autogtm-client-host":"relay.icloud.com",
      },
    });
  }
  expect(report().totals).toMatchObject({ pageViews:1, ctaClicks:1, filteredHits:8 });
  run("reply", { id:"failure", actionId:"invite", from:"mira@market.example", body:"550 5.1.1 User unknown" });
  expect(report().totals).toMatchObject({ trackedDeliveries:0, openBps:null, clickBps:null, pageViews:1, ctaClicks:1 });
  const stored = JSON.stringify(w.store.db.prepare("SELECT * FROM documents UNION ALL SELECT scope,collection,key,seq,data FROM events").all());
  for (const text of [key, "17.10.1.2", "192.0.2.1", "203.0.113.2", "relay.icloud.com", "MailProbe", agent]) {
    expect(stored).not.toContain(text);
  }
});

test("refuse unapproved destinations, reused tokens, link-free accounts, changed scope and expired bindings", async () => {
  const { run, analytics, tables, serve } = setup();
  await expect(serve({ proxyCidrs:["192.0.2.0/42"] })).rejects.toThrow("CIDR");
  expect(() => analytics({ ...issue, actionId:"invite" })).toThrow("together");
  expect(() => analytics({ ...email, destination:"https://another.example/form" })).toThrow("first-party");
  expect(() => analytics({ ...email, destination:origin + "/trial?name=private" })).toThrow("first-party");
  const binding = analytics(email);
  if (!("tracking" in binding)) throw new Error("Missing binding");
  const draft = { ...proposal, tracking:binding.tracking };
  const { subject, ...noSubject } = draft;
  expect(() => run("draft", noSubject)).toThrow("subject");
  expect(() => run("draft", { ...noSubject, subject, imageUrl:origin + "/asset.jpg" })).toThrow("attachments");
  expect(() => run("draft", { ...draft, contactId:"other" })).toThrow("Tracking");
  expect(() => run("draft", { ...draft, id:"other" })).toThrow();
  expect(() => run("draft", { ...draft, campaign:"pilots" })).toThrow();
  expect(() => run("draft", { ...draft, body:"No destination" })).toThrow();
  expect(() => run("draft", { ...draft, tracking:{ ...binding.tracking, origin:"https://elsewhere.example" } })).toThrow();
  run("account", { ...account, linkFree:true });
  expect(() => run("draft", draft)).toThrow("link-enabled");
  run("account", account);
  run("draft", draft);
  const { fingerprint } = tables.actions.get("invite");
  run("advance", { milliseconds:31 * 86400000 });
  expect(() => run("approve", { id:"invite", fingerprint, reviewer:"Editor" })).toThrow("Tracking");
  analytics({ ...email, actionId:"beforeDraft", contactId:"other" });
  run("forget", { id:"other" });
  expect(tables.analyticsSources.list().map(row => row.actionId)).toEqual(["invite"]);
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("a campaign with a web measurement source cannot be reassigned to a newly declared audience", () => {
  const { w } = setup();
  const { audiences, ...initial } = brief;
  w.create({ brief:{ ...initial, id:"legacy" } });
  analyticsCommand(w, "legacy", issue);
  const revise = (next:typeof audiences) =>
    w.run("legacy", "brief-review", { brief:{ ...initial, id:"legacy", audiences:next }, reason:"Split the audience" });
  expect(() => revise(audiences)).toThrow("new campaigns");
  expect(revise(audiences.slice(1))).toMatchObject({ committed:false });
});
