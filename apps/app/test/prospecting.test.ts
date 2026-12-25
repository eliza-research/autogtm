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
import { defaultEngineMainPath, sharedNodeCompileCacheDir } from "../server/console-bridge.ts";
import { createEngine } from "../server/engine-runner.ts";
import { createApi } from "../src/console/api.ts";

const story = 'spec/engine/index.md, "Story: Run a local prospecting pipeline"';
const product = "fleet-sales";
const revisedPitch = "Keep inspection notes with each vehicle.";

async function bound(locator: Locator, quint = "prospectDecision", expectedStory = story) {
  expect(await locator.getAttribute("data-story")).toBe(expectedStory);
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

async function socialQueue(page: Page) {
  await press(page, "Load social queue", "prospectSocialReady");
  await page.getByText("No social suggestions yet.", { exact: true }).waitFor();
}

// spec/app/index.md, "Story: Browse the workspace"
it("follows a market through research and outreach, then searches the prototype's files", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    await page.goto(new URL("../../../prototype/workspace.html", import.meta.url).href);
    const workspace = (locator: Locator) => bound(locator, "open", 'spec/app/index.md, "Story: Browse the workspace"');
    const button = (name: string) => workspace(page.getByRole("button", { name, exact: true }));
    const checkStep = async (name: string) => {
      expect(await (await button(name)).getAttribute("aria-current")).toBe("page");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    };
    const readSource = async (name: string, finding: string) => {
      const summary = await workspace(page.getByText(name, { exact: true }));
      await summary.click();
      expect(await page.locator("details[open]:visible").innerText()).toContain(finding);
    };
    await checkStep("1 · Market fit");
    const project = await workspace(page.getByRole("combobox", { name: "Project", exact: true }));
    await project.selectOption("New studio");
    for (const name of ["1 · Market fit", "2 · Find customers", "3 · Outreach", "All files"]) {
      await (await button(name)).click();
      await checkStep(name);
      expect(await page.getByRole("heading", { name, exact: true }).isVisible()).toBe(true);
      expect(await page.getByRole("heading", { name: "Hill Works" }).count()).toBe(0);
    }
    await project.selectOption("Field Notes");
    const markets = page.getByRole("group", { name: "Market segments", exact: true });
    await (await workspace(markets.getByRole("button", { name: /^Yard managers/u }))).click();
    expect(await page.getByRole("article").evaluate(el => el === document.activeElement)).toBe(true);
    expect(await page.getByText(/Measure how many managers reopen/u).isVisible()).toBe(true);
    await (await button("Find yard managers")).click();
    await checkStep("2 · Find customers");
    expect(await page.getByText("Yard managers · Research only").isVisible()).toBe(true);
    const segment = () => workspace(page.getByRole("combobox", { name: "Market segment", exact: true }));
    const company = (name: string) => page.getByRole("heading", { name, exact: true });
    expect(await (await segment()).inputValue()).toBe("yard-managers");
    expect(await company("Depot North").isVisible()).toBe(true);
    expect(await company("Hill Works").count()).toBe(0);
    await (await button("3 · Outreach")).click();
    await checkStep("3 · Outreach");
    expect(await (await segment()).inputValue()).toBe("yard-managers");
    expect(await company("Depot North").isVisible()).toBe(true);
    expect(await company("Hill Works").count()).toBe(0);
    const show = async (name: string, expected: string) => {
      const tab = await button(name);
      await tab.click();
      expect(await tab.getAttribute("aria-pressed")).toBe("true");
      expect(await page.getByRole("article").innerText()).toContain(expected);
    };
    await show("Plans", "Observe morning dispatch");
    await show("Drafts", "No drafts recorded.");
    await show("Replies", "Could we meet at seven?");
    await page.reload();
    await checkStep("3 · Outreach");
    expect(await (await segment()).inputValue()).toBe("yard-managers");
    expect(await company("Reply received").isVisible()).toBe(true);
    await show("Next steps", "Check the proposed time");
    await (await segment()).selectOption("All segments");
    expect(await company("Depot North").isVisible()).toBe(true);
    expect(await company("Hill Works").isVisible()).toBe(true);
    await (await segment()).selectOption("Yard managers");
    await (await button("1 · Market fit")).click();
    const market = await workspace(page.getByRole("combobox", { name: "Market segment", exact: true }));
    expect(await market.inputValue()).toBe("yard-managers");
    await market.selectOption("Field teams");
    expect(await page.getByText(/Measure how many crews use the checklist/u).isVisible()).toBe(true);
    await readSource("Fleet brief", "paper inspection logs");
    await (await button("Find field teams")).click();
    await checkStep("2 · Find customers");
    const priority = await workspace(page.getByRole("combobox", { name: "Priority", exact: true }));
    await priority.selectOption("P2");
    expect(await page.getByText("No matching candidates.").isVisible()).toBe(true);
    expect(await page.getByRole("heading", { name: "Hill Works" }).count()).toBe(0);
    await priority.selectOption("P1");
    expect(await page.getByRole("heading", { name: "Hill Works" }).isVisible()).toBe(true);
    await readSource("Target research", "Fleet operations");
    await (await button("Review outreach")).click();
    await checkStep("3 · Outreach");
    expect(await page.getByText("On hold · Sales lead · 15 January").isVisible()).toBe(true);
    await readSource("Outreach plan", "No delivery recorded.");
    expect(await company("Depot North").count()).toBe(0);
    await show("Drafts", "Could you show us");
    await show("Replies", "No replies recorded.");
    await show("Next steps", "Confirm the public route");
    await (await button("All files")).click();
    await checkStep("All files");
    const search = await workspace(page.getByRole("searchbox", { name: "Search this project", exact: true }));
    const collection = await workspace(page.getByRole("combobox", { name: "Collection", exact: true }));
    const files = page.getByRole("article");
    expect(await files.count()).toBe(3);
    await search.fill("HANDOFFS");
    expect(await files.count()).toBe(2);
    await collection.selectOption("Targets");
    expect(await files.innerText()).toContain("Target research");
    await collection.selectOption("Outreach");
    expect(await page.getByText("No matching files.").isVisible()).toBe(true);
    await search.clear();
    expect(await files.innerText()).toContain("Outreach plan");
    await collection.selectOption("Research");
    expect(await files.innerText()).toContain("Fleet brief");
    await collection.selectOption("All collections");
    expect(await files.count()).toBe(3);
    await (await button("1 · Market fit")).click();
    await checkStep("1 · Market fit");
    expect(await (await segment()).inputValue()).toBe("field-teams");
    await project.selectOption("New studio");
    await project.selectOption("Field Notes");
    expect(await (await segment()).inputValue()).toBe("");
    await page.goto(new URL("../../../prototype/workspace.html#project=field-notes&step=targets&segment=missing", import.meta.url).href);
    await page.reload();
    expect(await page.getByText(/Unknown segment/u).isVisible()).toBe(true);
    expect(await company("Depot North").count()).toBe(0);
    expect(await company("Hill Works").count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 60_000);

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
it("reviews a segment, holds a company and assigns a next step in the standalone prototype", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    await page.goto(new URL("../../../prototype/prospecting.html", import.meta.url).href);
    await press(page, "Approve Fleet teams");
    expect(await page.getByText("Fleet teams is approved").isVisible()).toBe(true);
    await press(page, "Focus Fleet teams");
    expect(await page.getByText("Outside focus").isVisible()).toBe(true);
    await choose(page, "Company decision", "relationship");
    expect(await page.getByText("Existing relationship. Check with the account owner.").isVisible()).toBe(true);
    await choose(page, "Company decision", "excluded");
    expect(await page.getByText("Company excluded from research.").isVisible()).toBe(true);
    await choose(page, "Company decision", "prospect");
    await press(page, "Disable Fleet teams");
    expect(await page.getByText("Segment disabled.").isVisible()).toBe(true);
    await press(page, "Edit Fleet teams");
    await fill(page, { Roles: "buyer,,manager" });
    await press(page, "Save segment");
    expect(await page.getByText("Fleet teams is disabled").isVisible()).toBe(true);
    await fill(page, { Roles: "buyer, manager", Pitch: revisedPitch });
    await press(page, "Save segment");
    expect(await page.getByText(revisedPitch).isVisible()).toBe(true);
    expect(await page.getByText("Fleet teams is proposed").isVisible()).toBe(true);
    await socialQueue(page);
    const inbox = page.getByRole("region", { name: "Inbox and follow-ups" });
    for (const text of ["2 unanswered · 1 uncertain · 1 for review", "fleet-mail · email", "workshop-team · LinkedIn",
      "Sam Reed · Hill Works", "Receipt queued. Check Sent and reconcile the outcome.", "Overdue"]) {
      expect(await inbox.getByText(text, { exact: true }).isVisible()).toBe(true);
    }
    await fill(page, { Owner: "office", "Due date": "2027-06-25", "Next action": "Review notes" });
    await press(page, "Save follow-up");
    expect(await page.getByText("Saved for office · 2027-06-25 · Review notes").isVisible()).toBe(true);
    expect(await inbox.getByText("Scheduled", { exact: true }).isVisible()).toBe(true);
    const screen = (name: string) => page.getByRole("region", { name, exact: true });
    expect(await screen("Today").getByText("3 waiting for you").isVisible()).toBe(true);
    await screen("Messages").getByRole("button", { name: "Edit message" }).click();
    await screen("Messages").getByLabel("Email text").fill("Hi Noor, could we show you one shift?");
    await screen("Messages").getByRole("button", { name: "Save as a new draft" }).click();
    expect(await screen("Messages").getByText("New draft saved. Approve it again.").isVisible()).toBe(true);
    await screen("Messages").getByRole("button", { name: "Approve message" }).click();
    expect(await screen("Messages").getByText("Approved with this exact text. Nothing was sent.").isVisible()).toBe(true);
    await screen("Messages").getByRole("button", { name: "I sent it" }).click();
    await screen("Messages").getByRole("combobox", { name: "Show" }).selectOption("reply");
    await screen("Messages").getByRole("button", { name: "Mark answered" }).click();
    const thread = page.getByRole("article", { name: "Copied thread" });
    expect(await screen("Today").getByText("1 waiting for you").isVisible()).toBe(true);
    await thread.getByRole("button", { name: "Waiting on them" }).click();
    expect(await screen("Today").getByText("Nothing waits for you").count()).toBe(2);
    await thread.getByRole("button", { name: "Undo" }).click();
    expect(await screen("Today").getByText("1 waiting for you").isVisible()).toBe(true);
    await thread.getByRole("button", { name: "They asked to stop" }).click();
    await thread.getByRole("button", { name: "Cancel" }).click();
    await thread.getByRole("button", { name: "They asked to stop" }).click();
    await thread.getByRole("button", { name: "Yes, stop for good" }).click();
    await thread.getByRole("button", { name: "Undo" }).click();
    expect(await thread.getByText("The thread moved back. The stop stays.").isVisible()).toBe(true);
    expect(await screen("Today").getByText("Nothing waits for you").count()).toBe(2);
    await screen("Messages").getByRole("combobox", { name: "Show" }).selectOption("activity");
    await screen("Messages").getByRole("button", { name: "Move to needs reply" }).click();
    expect(await screen("Messages").getByText("Moved to Replies.").isVisible()).toBe(true);
    await screen("Setup").getByRole("button", { name: "Check domain" }).click();
    expect(await screen("Setup").getByText("Reserved example name. It is never looked up.").isVisible()).toBe(true);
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
  const env = { ...process.env, NODE_COMPILE_CACHE: sharedNodeCompileCacheDir() };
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

async function reviewAudience(page: Page) {
  await page.getByRole("link", { name: "Segments", exact: false }).first().click();
  await click(page, "Add a segment", engineStory, "prospectDecision");
  await fill(page, { "Short ID": "fleet", Name: "Fleet teams", "Problem they have": "Missing vehicle inspections.", "Buying roles": "Operations director, Fleet manager",
    Pitch: revisedPitch, Ask: "Could we show you one shift handover?", "Follow-up pitch": "One short note on inspections.", "Follow-up ask": "Worth ten minutes?",
    Evidence: "Dispatch workshop notes." });
  await press(page, "Save segment");
  await said(page, "Segment saved. It waits for approval.");
  await click(page, "Approve", engineStory, "prospectDecision", page.getByRole("article", { name: "Fleet teams" }));
  await said(page, "Fleet teams is approved.");
  await page.getByRole("link", { name: "Companies", exact: true }).click();
  await press(page, "Add several");
  await fill(page, { "One company per line": ["Northfield Transit | northfield.example | 90 | 72 | https://northfield.example/careers",
    "Lakeside Freight | lakeside.example | 70 | 60 | Trade directory", "Quarry Lines | quarry.example | 50 | 40 | Trade directory",
    "Old Friends | friends.example | 50 | 40 | Existing customer"].join("\n") });
  await press(page, "Add companies");
  await said(page, "4 companies added.");
  const friends = page.getByRole("article", { name: "Old Friends" });
  await click(page, "Set aside", appStory("Work one project from research to results"), "reviewOpen", friends);
  await friends.getByText("Set aside from outreach").waitFor();
  await page.getByRole("link", { name: /^People/u }).click();
  for (const name of ["Rowan Day", "Noor Ellis", "Kit Marsh"]) {
    await press(page.getByRole("article", { name }), "Set role");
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

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
// spec/app/index.md, "Story: Approve messages and answer replies"
it("takes a project from a segment to approved, edited and skipped emails, and the ledger agrees after a reload", async () => {
  await withConsole(async (origin, path) => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => { errors.push(error.message); });
    try {
      page.setDefaultTimeout(30_000);
      await page.goto(origin + "/#/setup");
      await page.getByLabel("Short name", { exact: true }).fill("maya");
      await page.getByRole("button", { name: "Save name", exact: true }).click();
      await said(page, "Reviewing as maya.");
      await page.getByRole("navigation", { name: "Projects" }).getByRole("link", { name: /Field Notes/u }).click();
      await reviewAudience(page);
      const api = createApi(origin);
      await page.getByRole("link", { name: /^Segments/u }).click();
      await page.getByRole("article", { name: "Fleet teams" }).getByText("Approved", { exact: true }).waitFor();
      const before = await api.view(product);
      expect(before.wave.filter(row => row.ready).map(row => row.contactId)).toEqual(["rowan", "noor", "kit"]);
      await api.change(product, before.revision, { op: "decide", id: "yards", status: "disabled" });
      await click(page, "Focus on this", engineStory, "prospectDecision", page.getByRole("article", { name: "Fleet teams" }));
      await page.getByRole("alert").waitFor();
      expect((await api.view(product)).segments.find(row => row.id === "fleet")?.status).toBe("approved");

      await page.getByRole("link", { name: /^Email/u }).click();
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
      await said(page, "Approved.");
      await open("Kit Marsh");
      await click(page, "Skip", inboxStory, "approvalReady");
      await page.getByLabel("Why", { exact: true }).fill("Wrong person");
      await click(page, "Skip it", inboxStory, "approvalReady");
      await said(page, "Skipped.");
      await open("Noor Ellis");
      await click(page, "Edit", inboxStory, "approvalReady");
      await page.getByLabel("Subject", { exact: true }).fill("One question for Lakeside");
      await page.getByLabel("Opening sentence", { exact: true }).fill("Your team runs a night depot.");
      await page.getByRole("combobox", { name: "Public page it comes from" }).fill("https://lakeside.example/team");
      await click(page, "Save as a new draft", inboxStory, "approvalReady");
      await said(page, "A new draft is ready to read.");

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
      await said(page, "Approved.");

      await page.goto(origin + "/#/inbox/" + product + "/reply");
      const reply = page.getByRole("article", { name: "Sam Reed" });
      await reply.getByText("When can we review?").waitFor();
      await click(page, "Mark answered", inboxStory, "replyWaits");
      await fill(page, { "Next step": "Offer two times", Owner: "office", Due: "2026-06-19" });
      await page.getByRole("form").getByRole("button", { name: "Mark answered" }).click();
      await said(page, "Marked answered.");
      await page.getByText("No replies wait").waitFor();

      await page.goto(origin + "/#/inbox/" + product + "/click");
      await open("Rowan Day");
      await click(page, "Start sending by hand", 'spec/engine/index.md, "Story: Review an action before release"', "reserve");
      await click(page, "Say what happened", inboxStory, "clickOutcome");
      await click(page, "Not sure", inboxStory, "clickOutcome");
      await page.getByLabel("What you saw", { exact: true }).fill("The page closed");
      await page.getByRole("form").getByRole("button", { name: "Save", exact: true }).click();
      await said(page, "Saved.");
      expect(ledger(path).find(row => row.contactId === "rowan")?.phase).toBe("Uncertain");
      const today = await api.list();
      expect(today.projects[0]).toMatchObject({ toReply: 0, toApprove: 0, toClick: 1 });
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

function documents(path: string, collection: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT data FROM documents WHERE collection=?").all(collection).map(row => JSON.parse(String(row.data)) as Record<string, unknown>);
  } finally {
    db.close();
  }
}

// spec/app/index.md, "Copied threads wait beside replies"
// spec/app/index.md, "Activity shows copied mail and posts"
it("takes a copied thread and a copied email from arrival to a draft answer and a stop, and the ledger agrees", async () => {
  await withConsole(async (origin, path) => {
    const engine = createEngine({ mainPath: defaultEngineMainPath(), env: { ...process.env, NODE_COMPILE_CACHE: sharedNodeCompileCacheDir() }, timeoutMs: 60_000 });
    const copy = (command: string, input: object) => engine.write(["--db", path, command, product], input);
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(60_000);
    try {
      await copy("triage", { op: "upsert", platform: "linkedin", threadKey: "https://www.linkedin.com/messaging/thread/7", senderName: "Wren Hale", senderHandle: "wren-hale", subject: "Two depots",
        snippet: "Do you support two depots?", status: "hot_update", priority: "urgent" });
      await copy("activity", { op: "upsert", channel: "email", accountLabel: "Desk", accountType: "domain_email", direction: "inbound", status: "received", externalKey: "mail:7",
        fromAddr: "pia@quay.example", toAddr: "desk@fieldnotes.example", subject: "Your note", bodyPreview: "This is not for us. Leave it there.", permalink: "https://mail.quay.example/7" });
      const api = createApi(origin);
      await api.name("maya");
      expect((await api.list()).projects[0]).toMatchObject({ toReply: 2 });

      await page.goto(origin + "/#/inbox/" + product + "/reply");
      await page.getByRole("link", { name: /^Wren Hale/u }).click();
      const wren = page.getByRole("article", { name: "Wren Hale" });
      await wren.getByText("Do you support two depots?").waitFor();
      await wren.getByRole("textbox", { name: "Suggested reply" }).fill("Yes, each depot has its own view.");
      await click(page, "Save draft", inboxStory, "threadList");
      await said(page, "Reply saved as a draft.");
      await click(page, "Waiting on them", inboxStory, "threadList");
      await said(page, "Waiting on them.");

      await page.getByRole("link", { name: "Activity", exact: true }).click();
      const mail = page.getByRole("article", { name: "pia@quay.example" });
      expect(await mail.getByRole("link", { name: "mail.quay.example/7" }).getAttribute("rel")).toBe("noopener noreferrer");
      await click(page, "Move to needs reply", inboxStory, "threadList");
      await said(page, "Moved to Replies.");
      const pia = page.getByRole("article", { name: "pia", exact: true });
      await pia.getByText("This is not for us. Leave it there.").waitFor();
      const stop = 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"';
      await click(page, "They asked to stop", stop, "threadStop");
      await click(page, "Yes, stop for good", stop, "threadStop");
      await page.getByRole("status").getByText("on the stop list", { exact: false }).waitFor();
      await click(page, "Undo", inboxStory, "threadList");
      await page.getByRole("status").getByText("The stop stays", { exact: false }).waitFor();
      await pia.getByText("On the stop list. Do not write to them again.").waitFor();

      await copy("triage", { op: "upsert", platform: "email", threadKey: "mail:8", senderName: "Ada", senderHandle: "ada@pier.example", subject: "Your note", snippet: "Please take us off your list." });
      await page.reload();
      await page.goto(origin + "/#/inbox/" + product + "/reply");
      await page.getByRole("link", { name: /^Ada/u }).click();
      await page.getByRole("article", { name: "Ada" }).getByText("is not on the stop list yet", { exact: false }).waitFor();
      await click(page, "Confirm the stop", stop, "threadStop");
      await click(page, "Yes, stop for good", stop, "threadStop");
      await page.getByRole("status").getByText("on the stop list", { exact: false }).waitFor();

      const threads = documents(path, "gojiberry-inbox-triage");
      expect(threads.find(row => row.senderName === "Ada")).toMatchObject({ status: "closed_stop", suggestedReply: null, stop: { reviewer: "maya" } });
      expect(threads.find(row => row.senderName === "Wren Hale")).toMatchObject({ status: "waiting_on_them", suggestedReply: "Yes, each depot has its own view.", priority: "urgent" });
      expect(threads.find(row => row.senderName === "pia")).toMatchObject({ projectId: product, threadKey: "activity:email:mail:7", senderHandle: "pia@quay.example", status: "needs_reply",
        stop: { reviewer: "maya" } });
      expect(documents(path, "gojiberry-live-activity")).toMatchObject([{ externalKey: "mail:7", status: "received" }]);
      expect((await api.inbox(product)).threads.find(row => row.senderName === "pia")).toMatchObject({ suppressed: true });
      await copy("contact", { id: "pia", name: "Pia", company: "Quay", profiles: { email: "pia@quay.example" }, role: "buyer", title: "Lead", segment: "fleet", timeZone: "UTC", minor: false,
        basis: "business", permission: "Reviewed", sources: ["https://quay.example/team"], banned: false, fit: { audience: true, market: true, stage: true, size: true } });
      expect((await api.view(product)).people.find(row => row.contactId === "pia")).toMatchObject({ stage: "Do not contact" });
      expect((await api.list()).projects[0]).toMatchObject({ toReply: 1 });
      expect(ledger(path).filter(row => row.contactId !== "sam")).toEqual([]);
    } catch (cause) {
      const alerts = await page.getByRole("alert").allTextContents();
      throw alerts.length ? new Error(alerts.join("\n"), { cause }) : cause;
    } finally {
      engine.close();
      await browser.close();
    }
  });
}, 240_000);
