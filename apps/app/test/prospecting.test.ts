// spec/engine/index.md, "Story: Run a local prospecting pipeline"
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Locator, type Page } from "playwright";
import { expect, it } from "vitest";
import { defaultEngineMainPath } from "../server/console-bridge.ts";
import { createApi } from "../src/console/api.ts";
import { inboxItems } from "../src/console/messages.ts";

const story = 'spec/engine/index.md, "Story: Run a local prospecting pipeline"';
const product = "fleet-sales";
const revisedPitch = "Keep inspection notes with each vehicle.";

async function bound(locator: Locator, quint = "prospectDecision") {
  expect(await locator.getAttribute("data-story")).toBe(story);
  expect(await locator.getAttribute("data-quint")).toBe(quint);
  return locator;
}

async function press(page: Page | Locator, name: string, quint?: string) {
  const button = await bound(page.getByRole("button", { name, exact: true }), quint);
  await button.click();
}

async function fill(page: Page, fields: Record<string, string>, quint?: string) {
  for (const [name, value] of Object.entries(fields)) {
    const field = await bound(page.getByLabel(name, { exact: true }), quint);
    await field.fill(value);
  }
}

async function choose(page: Page, name: string, value: string, quint?: string) {
  const field = await bound(page.getByRole("combobox", { name, exact: true }), quint);
  await field.selectOption(value);
}

it("reviews a segment, holds a company and assigns a next step in the standalone prototype", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    await page.goto(new URL("../../../prototype/prospecting.html", import.meta.url).href);
    const screen = (name: string) => page.getByRole("region", { name, exact: true });
    const segments = screen("Segments"), companies = screen("Companies"), people = screen("People"), warmUp = screen("Warm up"), email = screen("Email"), messages = screen("Messages"), today = screen("Today"), setup = screen("Setup");
    const says = async (place: Locator, text: string) => { expect(await place.getByText(text, { exact: true }).first().isVisible()).toBe(true); };
    await says(segments, "Waits for your approval");
    await press(segments, "Approve");
    expect(await segments.getByText("In use", { exact: true }).count()).toBe(2);
    await press(segments, "Focus on this");
    await says(segments, "Waits while another is in focus");
    await says(people, "Ready for a first email");
    await choose(page, "Contact", "relationship");
    await says(companies.getByRole("status"), "Existing relationship");
    await choose(page, "Contact", "excluded");
    await says(people.getByRole("status"), "Do not contact");
    expect(await email.getByRole("button", { name: "Preview 1 email" }).count()).toBe(0);
    await choose(page, "Contact", "prospect");
    await email.getByRole("button", { name: "Preview 1 email" }).click();
    expect(await email.getByRole("article", { name: "Email to Rowan Day" }).isVisible()).toBe(true);
    await segments.getByRole("button", { name: "Turn off", exact: true }).click();
    await says(segments, "Off");
    await press(segments, "Edit");
    await fill(page, { "Who decides": "buyer,,manager" });
    await press(segments, "Save segment");
    await says(segments, "Off");
    await fill(page, { "Who decides": "buyer, manager", Pitch: revisedPitch });
    await press(segments, "Save segment");
    await says(segments, revisedPitch);
    await says(segments, "Waits for your approval");
    await press(warmUp, "Suggest a step", "prospectSocialReady");
    await says(warmUp, "Check it first");
    await press(warmUp, "I checked the page and the person", "prospectSocialReady");
    await says(warmUp, "Checked");
    await people.getByLabel("Due").fill("2027-06-25");
    await people.getByRole("button", { name: "Save next step" }).click();
    await says(people, "Next step by 25 Jun");
    const act = (name: string, on: string) => messages.getByRole("article", { name: on }).getByRole("button", { name, exact: true }).click();
    const told = async (text: string) => { expect(await messages.getByRole("status").getByText(text, { exact: true }).isVisible()).toBe(true); };
    const waits = () => today.getByRole("link").allTextContents();
    const start = "Add who you want to reach.", unsaved = "Someone asked to stop and is not on the stop list yet.";
    expect(await waits()).toEqual(["1 may have been sent", "3 to answer", "1 to approve", unsaved, start]);
    await today.getByRole("link", { name: unsaved }).click();
    await act("They asked to stop", "Lee North");
    await act("Stop writing", "Lee North");
    await told("Nobody will write to Lee North again.");
    expect(await waits()).toEqual(["1 may have been sent", "2 to answer", "1 to approve", start]);
    expect(await messages.getByRole("article").first().getAttribute("aria-label")).toBe("Drew Lane");
    await says(messages, "All email waits until you check the message to Drew Lane.");
    expect(await messages.getByRole("article", { name: "Noor Ellis" }).getByRole("button").allTextContents()).toEqual(["Skip"]);
    await act("I did not send it", "Drew Lane");
    expect(await today.getByRole("link", { name: "1 may have been sent" }).count()).toBe(1);
    const note = messages.getByRole("article", { name: "Drew Lane" }).getByLabel("Link, receipt or note");
    await note.fill("Not in the sent folder");
    await note.press("Enter");
    expect(await today.getByRole("link", { name: "1 may have been sent" }).count()).toBe(1);
    await act("I did not send it", "Drew Lane");
    await told("Closed without sending: Drew Lane");
    await act("Edit", "Noor Ellis");
    await messages.getByLabel("Email text").fill("Hi Noor, could we show you one shift?");
    await act("Save as a new draft", "Noor Ellis");
    await told("Ready to read again: Noor Ellis");
    await act("Approve", "Noor Ellis");
    await told("Approved: Noor Ellis");
    await act("Start sending by hand", "Noor Ellis");
    await act("Not sure", "Noor Ellis");
    expect(await waits()).toEqual(["1 may have been sent", "2 to answer", start]);
    await page.getByRole("button", { name: "Pause project" }).click();
    await says(today, "Paused");
    await messages.getByRole("article", { name: "Noor Ellis" }).getByLabel("Link, receipt or note").fill("https://mail.fieldnotes.example/sent/1");
    await act("I sent it", "Noor Ellis");
    await told("Marked as sent: Noor Ellis");
    await page.getByRole("button", { name: "Resume project" }).click();
    await act("They asked to stop", "Blair Fox");
    await act("Cancel", "Blair Fox");
    await act("Later", "Blair Fox");
    await act("In 3 days", "Blair Fox");
    await told("Back on 21 Jun: Blair Fox");
    await act("Approve reply", "Public comment");
    expect(await waits()).toEqual(["1 to send by hand", start]);
    await act("Start sending by hand", "Public comment");
    await messages.getByRole("article", { name: "Public comment" }).getByLabel("Link, receipt or note").fill("https://x.com/i/web/status/1");
    await act("I sent it", "Public comment");
    await says(today, "Nothing waits for you.");
    await messages.getByRole("button", { name: "Sent", exact: true }).click();
    expect(await messages.getByRole("article").allTextContents()).toEqual([expect.stringContaining("Does this work offline?"), expect.stringContaining("Noor")]);
    await says(setup, "Cannot send yet");
    await setup.getByRole("button", { name: "Check now" }).click();
    await says(setup, "A made-up name for practice. It is never looked up.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await browser.close();
  }
}, 60_000);

function seedLedger(path: string, env: NodeJS.ProcessEnv) {
  const register = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const script = String.raw`
    const [path, product, base] = process.argv.slice(1);
    const { Workspace } = await import(new URL("engine.vibe", base));
    const { prospecting } = await import(new URL("prospecting.vibe", base));
    const { reserve } = await import(new URL("dispatch.vibe", base));
    const w = new Workspace(path, true);
    try {
      w.startClock(Date.parse("2026-06-18T13:30:00Z"));
      const source = "https://fieldnotes.example/guide";
      w.create({ brief: { id: product, name: "Field Notes", url: "https://fieldnotes.example/", description: "Local fleet demo.",
        audience: "Fleet managers", goals: ["Review pilot"], markets: ["New York"], channels: ["email", "x"], evidence: [source] } });
      const tables = w.tables(product);
      const run = (command, input) => w.run(product, command, input);
      const caps = { dailyCap: 9, warmupDay: 20, risk: 0, linkFree: true, suspended: false };
      run("account", { ...caps, id: "fleet-mail", channel: "email", sender: "desk@fieldnotes.example", postalAddress: "1 Demo Plaza" });
      run("account", { ...caps, id: "fleet-x", channel: "x", sender: "fleetdesk" });
      const person = { role: "buyer", title: "Operations director", segment: "fleet", timeZone: "UTC", minor: false, basis: "business",
        permission: "Reviewed business route", banned: false, fit: { audience: true, market: true, stage: true, size: true } };
      for (const [id, name, company, domain] of [["rowan", "Rowan Day", "Northfield Transit", "northfield.example"],
        ["noor", "Noor Ellis", "Lakeside Freight", "lakeside.example"], ["kit", "Kit Marsh", "Quarry Lines", "quarry.example"],
        ["sam", "Sam Reed", "Hill Works", "hillworks.example"]]) {
        run("contact", { ...person, id, name, company, profiles: { email: id + "@" + domain }, sources: ["https://" + domain + "/team"] });
      }
      const id = "checklist-sam", reviewer = "operator";
      run("draft", { id, contactId: "sam", accountId: "fleet-mail", channel: "email", kind: "message", source, campaign: "fleet",
        subject: "Your requested checklist", body: "Sam, here is your checklist.\nField Notes · 1 Demo Plaza\nReply STOP to opt out." });
      const { fingerprint } = tables.actions.get(id);
      run("approve", { id, fingerprint, reviewer });
      w.store.transaction(() => reserve(tables, product, id, w.now(), fingerprint));
      run("reconcile", { id, reviewer, outcome: "confirmed", evidence: "simulated-receipt" });
      prospecting(w, product, { op: "segment", id: "yards", name: "Rental yards", problem: "Returns are checked twice.", roles: ["Yard manager"],
        pitch: "Check a return once.", ask: "Could we show you?", evidence: "Two calls", reviewer, revision: prospecting(w, product).revision });
      run("reply", { id: "question", actionId: id, from: "sam@hillworks.example", body: "When can we review?" });
    } finally { w.close(); }
  `;
  execFileSync(process.execPath, ["--import", register, "--input-type=module", "-e", script, path, product,
    pathToFileURL(defaultEngineMainPath()).href], { env });
}

async function withConsole(run: (url: string, path: string) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), "prospecting-ui-"));
  const path = join(directory, "simulation.sqlite");
  const env = { ...process.env, NODE_COMPILE_CACHE: join(directory, "cache") };
  try {
    seedLedger(path, env);
    const entry = fileURLToPath(new URL("../server/console.ts", import.meta.url));
    const server = spawn(process.execPath, [entry, "--db", path, "--port", "0"], { env, stdio: ["ignore", "pipe", "inherit"] });
    const output = createInterface({ input: server.stdout });
    try {
      for await (const line of output) {
        const url = /ready at (http:\/\/127\.0\.0\.1:\d+)\//u.exec(line)?.[1];
        if (url) {
          await run(url, path);
          return;
        }
      }
      throw new Error("The loopback operator console stopped before reporting a URL.");
    } finally {
      output.close();
      if (server.exitCode === null && server.signalCode === null) {
        const stopped = once(server, "exit");
        server.kill("SIGTERM");
        await stopped;
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const engineStory = story, appStory = (name: string) => `spec/app/index.md, "Story: ${name}"`;
const inboxStory = appStory("Approve messages and answer replies");
async function click(page: Page, name: string, binding: string, quint: string, scope: Page | Locator = page) {
  const button = scope.getByRole("button", { name, exact: true });
  expect(await button.getAttribute("data-story")).toBe(binding);
  expect(await button.getAttribute("data-quint")).toBe(quint);
  await button.click();
}
async function said(page: Page, text: string) {
  await page.getByRole("status").getByText(text, { exact: true }).waitFor();
}

function ledger(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT data FROM documents WHERE scope=? AND collection='action'").all(product).map(row => {
      const { packet, state, reviewedBy } = JSON.parse(String(row.data)) as {
        packet: { id: string; contactId: string; subject: string; body: string }; state: { phase: string }; reviewedBy?: string;
      };
      return { id: packet.id, contactId: packet.contactId, subject: packet.subject, body: packet.body, phase: state.phase, reviewer: reviewedBy };
    });
  } finally {
    db.close();
  }
}

async function show(page: Page, name: string) {
  const row = page.getByRole("article", { name, exact: true });
  await row.getByRole("button", { expanded: false }).click();
  return row;
}

async function reviewAudience(page: Page) {
  await page.getByRole("link", { name: "Segments", exact: true }).click();
  await click(page, "Add a segment", engineStory, "prospectDecision");
  await fill(page, { Name: "Fleet", "Who decides": "Operations director, Fleet manager", "Problem they have": "Missing vehicle inspections.",
    Pitch: revisedPitch, Ask: "Could we show you one shift handover?", "Follow-up pitch": "One short note on inspections.", "Follow-up ask": "Worth ten minutes?",
    Evidence: "Dispatch workshop notes." });
  await press(page, "Save segment");
  await said(page, "Segment saved. It waits for approval.");
  await click(page, "Approve", engineStory, "prospectDecision", page.getByRole("article", { name: "Fleet" }));
  await said(page, "Fleet is approved.");
  await page.getByRole("link", { name: "Companies", exact: true }).click();
  await press(page, "Add several");
  await fill(page, { "One company per line": ["Northfield Transit | northfield.example | 90 | 72 | https://northfield.example/careers",
    "Lakeside Freight | lakeside.example | 70 | 60 | Trade directory", "Quarry Lines | quarry.example | 50 | 40 | Trade directory",
    "Old Friends | friends.example | 50 | 40 | Existing customer"].join("\n") });
  await press(page, "Add companies");
  await said(page, "4 companies added.");
  const friends = await show(page, "Old Friends");
  await click(page, "Set aside", appStory("Work one project from research to results"), "reviewOpen", friends);
  await friends.getByText("Do not contact", { exact: true }).waitFor();
  await page.getByRole("link", { name: "People", exact: true }).click();
  for (const name of ["Rowan Day", "Noor Ellis", "Kit Marsh"]) {
    await press(await show(page, name), "Set role");
    await choose(page, "Role in the decision", "buyer");
    await fill(page, { Evidence: "The team page lists this role." });
    await press(page, "Save role");
    await said(page, name + "'s role is saved.");
  }
  await press(page.getByRole("article", { name: "Rowan Day" }), "Opening sentence");
  await fill(page, { "Opening sentence": "You are hiring two depot leads." });
  await page.getByRole("combobox", { name: "Public page it comes from" }).fill("https://northfield.example/team");
  await press(page, "Save sentence");
  await said(page, "Opening sentence saved.");
}

it("takes a project from a segment to approved, edited and skipped emails, and the ledger agrees after a reload", async () => {
  await withConsole(async (origin, path) => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => { errors.push(error.message); });
    try {
      page.setDefaultTimeout(30_000);
      await page.goto(origin + "/#/setup");
      await page.getByLabel("Your name", { exact: true }).fill("maya");
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await said(page, "Reviewing as maya.");
      await page.getByRole("navigation", { name: "Projects" }).getByRole("link", { name: /Field Notes/u }).click();
      await reviewAudience(page);
      const api = createApi(origin);
      await page.getByRole("link", { name: "Segments", exact: true }).click();
      await (await show(page, "Fleet")).getByText("In use", { exact: true }).waitFor();
      const before = await api.view(product);
      expect(before.wave.filter(row => row.ready).map(row => row.contactId)).toEqual(["rowan", "noor", "kit"]);
      await api.change(product, before.revision, { op: "decide", id: "yards", status: "disabled" });
      await click(page, "Focus on this", engineStory, "prospectDecision", page.getByRole("article", { name: "Fleet" }));
      await page.getByRole("alert").waitFor();
      expect((await api.view(product)).segments.find(row => row.id === "fleet")?.status).toBe("approved");

      await page.getByRole("link", { name: "Email", exact: true }).click();
      await page.reload();
      await click(page, "Preview 3 emails", inboxStory, "approvalReady");
      const exact = page.getByRole("article", { name: "Email to Rowan Day" });
      await exact.getByText("You are hiring two depot leads.").waitFor();
      expect(await exact.getByText("Reply STOP to opt out.").isVisible()).toBe(true);
      expect(ledger(path)).toHaveLength(1);
      await click(page, "Prepare 3 drafts", inboxStory, "approvalReady");
      await said(page, "Drafts are in the inbox, ready to approve.");

      await page.goto(origin + "/#/inbox/" + product + "/approve");
      const open = (name: string) => page.getByRole("link", { name: new RegExp("^" + name, "u") }).click();
      await open("Rowan Day");
      await page.getByRole("article", { name: "Rowan Day" }).getByText("You are hiring two depot leads.").waitFor();
      await click(page, "Approve", inboxStory, "approvalReady");
      await said(page, "Approved: Rowan Day");
      await open("Kit Marsh");
      await click(page, "Skip", inboxStory, "approvalReady");
      await click(page, "Wrong person", inboxStory, "approvalReady");
      await said(page, "Skipped: Kit Marsh");
      await open("Noor Ellis");
      await click(page, "Edit", inboxStory, "approvalReady");
      await page.getByLabel("Subject", { exact: true }).fill("One question for Lakeside");
      await page.getByLabel("Opening sentence", { exact: true }).fill("Your team runs a night depot.");
      await page.getByRole("combobox", { name: "Public page it comes from" }).fill("https://lakeside.example/team");
      await click(page, "Save as a new draft", inboxStory, "approvalReady");
      await said(page, "Ready to read again: Noor Ellis");

      await page.reload();
      await page.getByRole("article", { name: "Noor Ellis" }).getByText("Your team runs a night depot.").waitFor();
      const saved = ledger(path);
      const of = (contactId: string) => saved.filter(row => row.contactId === contactId);
      expect(of("rowan")).toMatchObject([{ phase: "Approved", reviewer: "maya" }]);
      expect(of("rowan")[0]?.body).toContain("Hi Rowan,\n\nYou are hiring two depot leads.\n\n" + revisedPitch);
      expect(of("kit").map(row => row.phase)).toEqual(["Cancelled"]);
      expect(of("noor").map(row => row.phase).sort()).toEqual(["Cancelled", "Draft"]);
      expect(of("noor").find(row => row.phase === "Draft")).toMatchObject({ subject: "One question for Lakeside" });
      await click(page, "Approve", inboxStory, "approvalReady");
      await said(page, "Approved: Noor Ellis");

      await page.goto(origin + "/#/inbox/" + product + "/reply");
      const reply = page.getByRole("article", { name: "Sam Reed" });
      await reply.getByText("When can we review?").waitFor();
      await click(page, "Answered", inboxStory, "replyWaits");
      await said(page, "Answered: Sam Reed");
      await page.getByRole("region", { name: "Reply", exact: true }).waitFor({ state: "detached" });
      expect((await api.view(product)).followups).toMatchObject([{ contactId: "sam", owner: "maya", status: "done" }]);

      await page.goto(origin + "/#/inbox/" + product + "/click");
      await open("Rowan Day");
      await click(page, "Start sending by hand", 'spec/engine/index.md, "Story: Review an action before release"', "reserve");
      await click(page, "Not sure", inboxStory, "clickOutcome");
      await said(page, "Check later: Rowan Day");
      await page.getByRole("note", { name: "May have been sent" }).waitFor();
      expect(await page.getByRole("button", { name: "Copy text", exact: true }).count()).toBe(0);
      expect(ledger(path).find(row => row.contactId === "rowan")?.phase).toBe("Uncertain");
      const today = await api.list();
      expect(today.projects[0]).toMatchObject({ toCheck: 1, toReply: 0, toApprove: 0, toClick: 1 });
      expect(inboxItems("check", await api.view(product), []).map(row => [row.title, row.line])).toEqual([["Rowan Day", "May have been sent"]]);
      await page.goto(origin + "/#/");
      await page.getByRole("link", { name: "1 may have been sent", exact: true }).click();
      const uncertain = page.getByRole("region", { name: "Check first", exact: true }).getByRole("link");
      await uncertain.first().waitFor();
      expect(await uncertain.count()).toBe(1);
      expect(errors).toEqual([]);
    } catch (cause) {
      const alerts = await page.getByRole("alert").allTextContents();
      if (alerts.length || errors.length) throw new Error([...alerts, ...errors].join("\n"), { cause });
      throw cause;
    } finally {
      await browser.close();
    }
  });
}, 180_000);
