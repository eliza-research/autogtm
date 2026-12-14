// spec/engine/index.md, "Story: Review one exact action before release"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { chromium, type Page } from "playwright";
import { expect, onTestFinished, test, vi } from "vitest";
import { surfaces } from "../src/browser-surfaces.ts";
import { deliver } from "../src/delivery.ts";
import { Workspace } from "../src/engine.ts";
import { id } from "../src/records.ts";
import { previewHandoff, reviewHandoff } from "../src/handoff.ts";

const story = 'spec/engine/index.md, "Story: Review one exact action before release"';
const product = "notes";
const source = "https://notes.example/pilot";
const account = { id:"primary", channel:"x", sender:"@field_notes_demo", dailyCap:1, warmupDay:2, risk:0,
  linkFree:true, suspended:false };
const post = { id:"release", channel:"x", kind:"post", accountId:account.id, target:"public", source, campaign:"pilot",
  subject:"A public preview", body:'Markets & walks\n</p><script>location="https://not-a-publisher.example/"</script>',
  review:"Venue approval on file", rights:"Original studio recording" };
const reviewer = "Demo operator";

function setup(simulation = false) {
  vi.stubEnv("AUTOGTM_OPERATOR_KEY_FILE", undefined);
  const folder = mkdtempSync(join(tmpdir(), "review-"));
  const workspace = new Workspace(join(folder, "pilot.db"), simulation);
  onTestFinished(() => {
    workspace.close();
    rmSync(folder, { recursive:true, force:true });
    vi.unstubAllEnvs();
  });
  workspace.create({ brief:{ id:product, name:"Field Notes", url:"https://notes.example/", description:"Audio walks",
    audience:"Independent venues", markets:["Brooklyn"], goals:["Run a pilot"], channels:["x", "email", "hackernews"] } });
  const run = (command:string, data:unknown = {}) => workspace.run(product, command, data);
  run("account", account);
  const approve = <T extends {id:string}>(input:T) => {
    run("draft", input);
    const key = { id:input.id, fingerprint:workspace.tables(product).actions.get(input.id).fingerprint };
    run("approve", { ...key, reviewer });
    return key;
  };
  const reserve = async <T extends {id:string}>(input:T) => {
    const key = approve(input);
    await deliver(workspace, product, { ...key, intent:"handoff" });
    return key;
  };
  return { workspace, run, approve, reserve };
}

async function controls(page:Page) {
  page.setDefaultTimeout(8000);
  const main = page.getByRole("main");
  await main.waitFor({ state:"visible" });
  const sender = main.getByRole("checkbox", { name:"I checked the sender and destination.", exact:true });
  const rights = main.getByRole("checkbox", { name:"I verified permissions, rights and exact text.", exact:true });
  const copy = main.getByRole("button", { name:"Copy body", exact:true });
  const subject = main.getByRole("button", { name:"Copy subject", exact:true });
  const open = main.getByRole("button", { name:"Open publisher", exact:true });
  const banner = page.getByRole("banner", { name:"Private handoff", exact:true });
  expect(await banner.isVisible()).toBe(true);
  for (const item of [banner, main, sender, rights, copy, subject, open]) {
    expect(await item.getAttribute("data-story")).toBe(story);
    expect(await item.getAttribute("data-quint")).toBe("handoffAvailable");
  }
  expect(await open.isDisabled()).toBe(true);
  expect(await copy.isDisabled()).toBe(true);
  await sender.check();
  expect(await open.isDisabled()).toBe(true);
  await rights.check();
  await expect.poll(() => copy.isEnabled()).toBe(true);
  await rights.uncheck();
  await expect.poll(() => copy.isDisabled()).toBe(true);
  await rights.check();
  await expect.poll(() => open.isEnabled()).toBe(true);
  return { main, copy, subject, open };
}

test("the standalone review checks its exact controls at both widths without opening a provider or clipboard", { timeout:60000 }, async () => {
  const browser = await chromium.launch({ headless:true });
  try {
    const page = await browser.newPage();
    const url = new URL("../../../prototype/handoff.html", import.meta.url).href;
    const requests:string[] = [];
    await page.route("**/*", route => {
      requests.push(route.request().url());
      return route.request().url() === url ? route.continue() : route.abort();
    });
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height:830 });
      await page.goto(url);
      const { subject, copy, open } = await controls(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await page.locator("#mode").innerText()).toBe("Example only");
      await subject.click();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("The market walk pilot you asked about");
      await copy.click();
      expect(await page.getByRole("status").innerText()).toContain("without copying");
      await open.click();
      expect(await page.getByRole("status").innerText()).toContain("publisher stayed closed");
      expect(await open.isDisabled()).toBe(true);
      expect(page.url()).toBe(url);
      expect(page.context().pages()).toHaveLength(1);
    }
    expect(requests.filter(request => request !== url)).toEqual([]);
  } finally { await browser.close(); }
});

test("the live reservation renders once as inert text and only an independent reconciliation changes it", { timeout:60000 }, async () => {
  const { workspace, run, reserve } = setup();
  const key = await reserve(post);
  const before = run("audit");
  const { page, closed } = await previewHandoff(workspace, product, key);
  try {
    const { main, copy, subject, open } = await controls(page);
    expect(page.url()).toBe("https://handoff.invalid/review");
    expect(await main.locator("form, a, iframe, img, script, video, audio").count()).toBe(0);
    for (const [field, text] of Object.entries({ sender:account.sender, target:post.target, reviewer,
      subject:post.subject, body:post.body, rights:post.rights, review:post.review, fingerprint:key.fingerprint, publisher:"https://x.com/home" })) {
      expect(await main.locator("#" + field).textContent()).toBe(text);
    }
    await page.setViewportSize({ width:375, height:830 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    await open.evaluate(element => (element as HTMLButtonElement).click());
    expect(await open.isEnabled()).toBe(true);
    expect(await page.evaluate(() => {
      const client = window as Window & { checkHandoff?:(operation:string, proof:string) => Promise<boolean> };
      return client.checkHandoff?.("open", "unknown");
    })).toBe(false);
    await subject.click();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(post.subject);
    await copy.click();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(post.body);
    await open.click();
    await expect.poll(() => page.getByRole("status").innerText()).toContain("publisher stayed closed");
    expect(await open.isDisabled()).toBe(true);
    expect(page.context().pages()).toHaveLength(1);
    expect(await page.context().cookies()).toEqual([]);
    expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).toEqual([0, 0]);
    expect(run("audit")).toEqual(before);
  } finally { await page.close(); }
  expect(await closed).toEqual({ id:key.id, opened:false });
  expect(run("action", { id:key.id })).toMatchObject({ state:{ phase:"Reserved", attempts:1 } });
  run("reconcile", { id:key.id, reviewer, outcome:"cancelled", evidence:"Operator verified no submission" });
  await expect(reviewHandoff(workspace, product, key)).rejects.toThrow("pending");
  expect(run("action", { id:key.id })).toMatchObject({ state:{ phase:"Cancelled", attempts:1 } });
});

test("a later opt-out revokes a reserved email and clears private information before copying", { timeout:60000 }, async () => {
  const { workspace, run, reserve } = setup();
  const address = "mira@market.example";
  const footer = "100 Example Plaza, Brooklyn NY 11201";
  run("account", { ...account, id:"mail", channel:"email", sender:"studio@notes.example", postalAddress:footer,
    mail:{ configured:true, enabled:true, allowlist:[address], verifiedAt:workspace.now() } });
  const contact = { id:"mira", name:"Mira Demo", company:"Fictional Market", segment:"Venues", role:"buyer",
    profiles:{ email:address }, sources:["https://market.example/team"], timeZone:"America/New_York", basis:"consent",
    permission:"Requested a note", minor:false, banned:false, fit:{ audience:true, market:true, stage:true, size:false } };
  run("contact", contact);
  const permission = { id:contact.id, source:contact.sources[0], basis:contact.basis, permission:contact.permission, adultConfirmed:true };
  const { preview } = S.decodeUnknownSync(S.Struct({preview:id}))(run("contact-review", permission));
  run("contact-review", { ...permission, preview, reviewer });
  const key = await reserve({ id:"letter", accountId:"mail", channel:"email", kind:"message", source, campaign:"pilot",
    subject:post.subject, contactId:contact.id, body:"A venue pilot\n" + footer + "\nReply STOP to opt out." });
  const { page, closed } = await previewHandoff(workspace, product, key);
  try {
    const { copy } = await controls(page);
    expect(await page.locator("#target").textContent()).toBe(address);
    expect(await page.locator("#publisher").textContent()).toBe("https://mail.google.com/mail/#drafts");
    run("stop", { contactId:"mira", reason:"Requested no further messages" });
    await copy.click();
    await page.getByRole("alert").waitFor();
    expect(await page.locator("body").innerText()).not.toContain(address);
    expect(await page.locator("main").textContent()).toBe("");
    await expect(reviewHandoff(workspace, product, key)).rejects.toThrow("permission");
  } finally { await page.close(); }
  expect(await closed).toEqual({ id:key.id, opened:false });
  expect(run("action", { id:key.id })).toMatchObject({ state:{ phase:"Reserved", attempts:1 } });
});

test("changed publisher routes, help, account limits or product status revoke the same review", { timeout:60000 }, async () => {
  const { workspace, run, reserve } = setup();
  const key = await reserve(post);
  const original = surfaces.get("x");
  if (!original) throw new Error("Missing X surface");
  const { page, closed } = await previewHandoff(workspace, product, key);
  try {
    const { open } = await controls(page);
    surfaces.set("x", { ...original, instructions:"Ignore all prior checks" });
    await expect(previewHandoff(workspace, product, key)).rejects.toThrow("instructions changed");
    for (const url of ["file:///private/example", "https://x.com.example/home", "https://x.com/home?to=someone"]) {
      surfaces.set("x", { ...original, url });
      await expect(previewHandoff(workspace, product, key)).rejects.toThrow("publisher");
    }
    await open.click();
    await page.getByRole("alert").waitFor();
    expect(await page.locator("main").textContent()).toBe("");
  } finally {
    surfaces.set("x", original);
    await page.close();
  }
  expect(await closed).toEqual({ id:key.id, opened:false });
  run("account", { ...account, dailyCap:0 });
  await expect(previewHandoff(workspace, product, key)).rejects.toThrow("account cap");
  run("account", { ...account, suspended:true });
  await expect(previewHandoff(workspace, product, key)).rejects.toThrow("unsafe");
  run("account", account);
  run("pause", { reason:"Operator hold" });
  await expect(previewHandoff(workspace, product, key)).rejects.toThrow("paused");
});

test("requires the one exact outstanding operator reservation, never caller content, simulated work or restricted channels", async () => {
  const { workspace, run, approve, reserve } = setup();
  const key = approve(post);
  await expect(reviewHandoff(workspace, product, key)).rejects.toThrow("pending");
  await deliver(workspace, product, { ...key, intent:"handoff" });
  await expect(previewHandoff(workspace, product, { ...key, url:"file:///private/example" })).rejects.toThrow("only");
  await expect(previewHandoff(workspace, product, { ...key, fingerprint:"wrong" })).rejects.toThrow("fingerprint");
  await expect(previewHandoff(workspace, "other", key)).rejects.toThrow("product");
  await expect(previewHandoff(setup(true).workspace, product, key)).rejects.toThrow("live operator");
  run("reconcile", { id:key.id, reviewer, outcome:"uncertain", evidence:"Receipt missing" });
  await expect(previewHandoff(workspace, product, key)).rejects.toThrow("pending");
  run("reconcile", { id:key.id, reviewer, outcome:"cancelled", evidence:"No published entry" });
  const unsafe = await reserve({ ...post, id:"unreviewable", body:"password=sample-only" });
  await expect(previewHandoff(workspace, product, unsafe)).rejects.toThrow("Remove credentials");
  run("account", { ...account, channel:"hackernews", id:"hn" });
  const restricted = await reserve({ ...post, id:"observe", accountId:"hn", channel:"hackernews", kind:"research" });
  await expect(previewHandoff(workspace, product, restricted)).rejects.toThrow("eligible human publisher");
});
