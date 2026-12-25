import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Locator, type Page } from "playwright";
import { Schema as S } from "effect";
import { expect, it } from "vitest";
import { defaultEngineMainPath, sharedNodeCompileCacheDir } from "../server/console-bridge.ts";
import { createHttpConsoleClient } from "../src/console/client.ts";

const story = 'spec/engine/index.md, "Story: Run a local prospecting pipeline"';
const product = "fleet-sales";
const revisedPitch = "Keep inspection notes with each vehicle.";
const approvedPage = S.decodeUnknownSync(S.Struct({ items: S.Array(S.Struct({ review: S.Struct({ record: S.String, digest: S.String }) })),
  decisions: S.Struct({ approved: S.Int, pending: S.Int }) }));

async function bound(locator: Locator, quint = "prospectDecision", expectedStory = story) {
  expect(await locator.getAttribute("data-story")).toBe(expectedStory);
  expect(await locator.getAttribute("data-quint")).toBe(quint);
  return locator;
}

async function press(page: Page, name: string, quint?: string) {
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
    const verdict = await workspace(page.getByRole("combobox", { name: "Decision", exact: true }));
    const standing = page.getByRole("status");
    await press(page, "Approve Hill Works", "prospectReviewReady");
    expect(await standing.innerText()).toBe("Approved");
    await press(page, "Exclude Hill Works", "prospectReviewReady");
    expect(await standing.innerText()).toBe("Excluded");
    await verdict.selectOption("To review");
    expect(await page.getByText("No matching candidates.").isVisible()).toBe(true);
    await verdict.selectOption("Excluded");
    await press(page, "Exclude Hill Works", "prospectReviewReady");
    expect(await company("Hill Works").count()).toBe(0);
    await verdict.selectOption("To review");
    expect(await company("Hill Works").isVisible()).toBe(true);
    await verdict.selectOption("All decisions");
    await priority.selectOption("");
    await (await segment()).selectOption("All segments");
    expect(await company("Depot North").isVisible()).toBe(true);
    expect(await page.getByRole("group", { name: "Decision for Depot North" }).count()).toBe(0);
    await (await segment()).selectOption("Field teams");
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
    const { reserve } = await import(new URL("dispatch.vibe", base));
    const w = new Workspace(path, true);
    try {
      w.startClock(Date.parse("2026-06-18T13:30:00Z"));
      const source = "https://pilot.example.com/guide";
      w.create({ brief: { id: product, name: "Field Notes", url: "https://pilot.example.com/", description: "Local fleet demo.",
        audience: "Fleet managers", goals: ["Review pilot"], markets: ["New York"], channels: ["email", "x"], evidence: [source] } });
      const tables = w.tables(product);
      const run = (command, input) => w.run(product, command, input);
      const caps = { dailyCap: 4, warmupDay: 10, risk: 0, linkFree: true, suspended: false };
      run("account", { ...caps, id: "fleet-mail", channel: "email", sender: "desk@pilot.example.com", postalAddress: "1 Demo Plaza" });
      run("account", { ...caps, id: "fleet-x", channel: "x", sender: "fleetdesk" });
      const person = { role: "buyer", title: "Operations director", segment: "fleet", timeZone: "UTC", minor: false,
        banned: false, fit: { audience: true, market: true, stage: true, size: true } };
      run("contact", { ...person, id: "rowan", name: "Rowan Day", company: "Northfield Transit", basis: "research",
        profiles: { email: "rowan@northfield.example", x: "rowandemo" }, sources: ["https://northfield.example/team"] });
      for (const [contactId, name, company, domain] of [["sam", "Sam Reed", "Hill Works", "hill.example"],
        ["drew", "Drew Lane", "West Bay", "westbay.example"]]) {
        const email = contactId + "@" + domain;
        run("contact", { ...person, id: contactId, name, company, basis: "consent", permission: "Requested a checklist",
          profiles: { email }, sources: ["https://" + domain + "/team"] });
        const id = "checklist-" + contactId, reviewer = "operator";
        run("draft", { id, contactId, accountId: "fleet-mail", channel: "email", kind: "message", source, campaign: "pilot",
          subject: "Your requested checklist", body: name + ", here is your requested inspection checklist.\nField Notes · 1 Demo Plaza\nReply STOP to opt out." });
        const fingerprint = tables.actions.get(id).fingerprint;
        run("approve", { id, fingerprint, reviewer });
        w.store.transaction(() => reserve(tables, product, id, w.now(), fingerprint));
        if (contactId === "sam") {
          run("reconcile", { id, reviewer, outcome: "confirmed", evidence: "simulated-receipt" });
          run("reply", { id: "question", actionId: id, from: email, body: "When can we review?" });
        }
      }
      w.store.transaction(() => {
        for (const [key, name, priorityTier, links] of [["bay", "West Bay", "P0", {}],
          ["northfield", "Northfield Transit", "P1", { segment_id: "fleet", company_id: "northfield.example" }]]) {
          w.store.write(product, "target-list", key, { id: key, rowKind: "target", name, priorityTier, angle: "fleet",
            why: name + " runs a depot", ...links }, w.now(), "imported target");
        }
      });
    } finally { w.close(); }
  `;
  execFileSync(process.execPath, ["--import", register, "--input-type=module", "-e", script, path, product,
    pathToFileURL(defaultEngineMainPath()).href], { env });
}

async function withConsole(run: (url: string) => Promise<void>) {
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
          await run(url);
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

async function decide(page: Page, label: string, expected: string) {
  await press(page, label + " Fleet teams");
  await page.getByRole("status", { name: "Fleet teams is " + expected }).waitFor();
}

async function reviewSocial(page: Page) {
  const quint = "prospectSocialReady";
  await press(page, "Social");
  await socialQueue(page);
  await press(page, "New suggestion", quint);
  await choose(page, "Contact", "rowan", quint);
  await choose(page, "Interaction", "comment", quint);
  await fill(page, { "Campaign ID": "fleet-pilot", "Reason for this interaction": "Public checklist discussion.",
    "Post URL without tracking parameters": "https://x.com/rowandemo/status/12345",
    "Observed in the last 24 hours (UTC)": "2026-06-18T13:00",
    "Suggested comment · up to 280 characters, no links": "Do you check tires before or after the walkaround?" }, quint);
  await press(page, "Save suggestion", quint);
  await page.getByText("proposed · held", { exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "Mark reviewed" }).count()).toBe(0);
  await press(page, "Edit suggestion", quint);
  await fill(page, { "Suggested comment · up to 280 characters, no links": "How do you handle a shift change?" }, quint);
  await press(page, "Save changes", quint);
  await page.getByText("How do you handle a shift change?", { exact: true }).waitFor();
  await press(page, "Skip suggestion", quint);
  await page.getByText("Saved locally as skipped.").waitFor();
}

async function reviewCompanies(page: Page) {
  await press(page, "Companies");
  await press(page, "Add company");
  await fill(page, { "Company name": "Northfield Transit", Domain: "northfield.example", "Value (0–100)": "90",
    "Urgency (0–100)": "72", Evidence: "Confirmed project." });
  await choose(page, "Segment", "fleet");
  await choose(page, "Company decision", "prospect");
  await press(page, "Save company");
  await page.getByText("northfield.example · fleet · prospect").waitFor();
  await press(page, "Add signal");
  await choose(page, "Company", "northfield.example");
  await choose(page, "Signal type", "hiring");
  await fill(page, { Source: "https://northfield.example/careers", "Observed on": "2026-06-14", Evidence: "Open depot roles." });
  await press(page, "Save signal");
  await page.getByText("2026-06-14 · hiring · Current").waitFor();
  await press(page, "People");
  await press(page, "Review Rowan Day");
  await choose(page, "Company", "northfield.example");
  await choose(page, "Buying role", "buyer");
  await fill(page, { Evidence: "The team page lists Rowan as operations director." });
  await press(page, "Save role");
  await page.getByText("northfield.example · fleet · Score", { exact: false }).waitFor();
  expect(await page.getByText("buyer · northfield.example · The team page lists Rowan as operations director.").isVisible()).toBe(true);
  await reviewSocial(page);
  await press(page, "Companies");
  await press(page, "Review Northfield Transit");
  await choose(page, "Company decision", "relationship");
  await press(page, "Save company");
  await page.getByText("northfield.example · fleet · relationship").waitFor();
  expect(await page.getByText("Existing relationship. Check with the account owner.").isVisible()).toBe(true);
}

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
it("persists console decisions and refuses an operator who submits a stale revision", async () => {
  await withConsole(async origin => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => { errors.push(error.message); });
    try {
      page.setDefaultTimeout(30_000);
      await page.goto(origin);
      const client = createHttpConsoleClient(origin);
      if (!client.loadProspecting || !client.updateProspecting) throw new Error("Missing prospect bridge");
      const baseline = await client.loadProduct(product);
      await press(page, "Prospecting");
      await press(page, "Add segment");
      await fill(page, { "Segment ID": "fleet", "Segment name": "Fleet teams", Problem: "Missing vehicle inspections.",
        Roles: "Operations director, Fleet manager", Pitch: "Shared vehicle inspection log.",
        Ask: "Show us a shift handover?", Evidence: "Dispatch workshop notes." });
      await press(page, "Save segment");
      await decide(page, "Approve", "approved");
      const snapshot = await client.loadProspecting(product);
      expect(snapshot.segments).toMatchObject([{ id: "fleet", status: "approved", active: true }]);
      await client.updateProspecting(product, { op: "decide", revision: snapshot.revision, reviewer: "another-operator", id: "fleet", status: "focused" });
      await press(page, "Disable Fleet teams");
      await page.getByRole("region", { name: "Prospecting pipeline" }).getByRole("alert").waitFor();
      expect((await client.loadProspecting(product)).segments[0].status).toBe("focused");
      await page.reload();
      await press(page, "Prospecting");
      await page.getByRole("status", { name: "Fleet teams is focused" }).waitFor();
      await decide(page, "Disable", "disabled");
      await press(page, "Edit Fleet teams");
      await fill(page, { Pitch: revisedPitch });
      await press(page, "Save segment");
      await page.getByRole("status", { name: "Fleet teams is proposed" }).waitFor();
      expect((await client.loadProspecting(product)).segments[0]).toMatchObject({ active: false, pitch: revisedPitch });
      await decide(page, "Focus", "focused");
      await reviewCompanies(page);
      await press(page, "Follow-ups");
      const inbox = page.getByRole("region", { name: "Inbox and follow-ups" });
      await inbox.getByText("1 unanswered · 1 uncertain · 0 for review").waitFor();
      expect(await inbox.getByText("fleet-mail", { exact: true }).isVisible()).toBe(true);
      expect(await inbox.getByText("email · checklist-drew · Reserved").isVisible()).toBe(true);
      expect(await inbox.getByText("email · checklist-sam · 2026-06-18 13:30 UTC").isVisible()).toBe(true);
      await press(page, "Schedule follow-up for Sam Reed");
      expect(await page.getByRole("combobox", { name: "Contact" }).inputValue()).toBe("sam");
      await fill(page, { Owner: "office", "Due date": "2026-06-17", "Next action": "Review notes" });
      await press(page, "Save follow-up");
      await page.getByText("Review notes", { exact: true }).waitFor();
      expect(await inbox.getByText("office · 2026-06-17 · Overdue").isVisible()).toBe(true);
      await press(page, "Edit follow-up for Sam Reed");
      await choose(page, "Follow-up status", "done");
      await press(page, "Save follow-up");
      await page.getByText("office · 2026-06-17 · done").waitFor();
      const result = await client.loadProspecting(product);
      expect(result.companies).toMatchObject([{ status: "relationship", value: 90, urgency: 72 }]);
      expect(result.signals).toMatchObject([{ kind: "hiring", current: true }]);
      expect(result.social).toMatchObject({ skipped: 1, recorded: 0 });
      expect(result.followups).toMatchObject([{ contactId: "sam", owner: "office", status: "done", next: "Review notes" }]);
      expect(result.wave.some(item => item.ready)).toBe(false);
      expect((await client.loadProduct(product)).totals.sent).toBe(baseline.totals.sent);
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

// spec/engine/index.md, "Decide which research prospects to pursue"
// spec/app/index.md, "Show each prospect's current decision"
it("decides on research prospects from the dashboard while HQ follows and a stale choice is refused", async () => {
  await withConsole(async origin => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    const quint = "prospectReviewReady";
    try {
      page.setDefaultTimeout(30_000);
      const client = createHttpConsoleClient(origin);
      const { loadProspecting: load, updateProspecting: update } = client;
      if (!load || !update) throw new Error("Missing prospect bridge");
      const reviewer = "another-operator";
      const revision = async () => (await load(product)).revision;
      const employ = async (status: "prospect" | "relationship") => update(product, { op: "company", reviewer, revision: await revision(),
        domain: "northfield.example", name: "Northfield Transit", segment: "fleet", status, value: 80, urgency: 60, evidence: "Confirmed project." });
      await update(product, { op: "segment", reviewer, revision: await revision(), id: "fleet", name: "Fleet teams", problem: "Missing inspections.", roles: ["Manager"],
        pitch: revisedPitch, ask: "Show us a handover?", evidence: "Workshop notes." });
      await update(product, { op: "decide", reviewer, revision: await revision(), id: "fleet", status: "approved" });
      await employ("prospect");
      const employer = async () => (await load(product)).companies.find(row => row.domain === "northfield.example")?.status;
      await page.goto(origin + "/?library=" + product + "&step=targets");
      const rows = page.getByRole("listitem");
      const saved = page.getByRole("status", { name: "Saved decision" });
      const pressed = (name: string) => page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
      await page.getByRole("button", { name: "Approve West Bay", exact: true }).waitFor();
      expect(await rows.first().innerText()).toContain("Northfield Transit");
      expect(await rows.first().innerText()).toContain("Fleet teams");
      await press(page, "Approve West Bay", quint);
      await saved.getByText("West Bay · Approved").waitFor();
      const filter = page.getByRole("combobox", { name: "Decision", exact: true });
      await filter.selectOption("approved");
      await page.getByText("1–1 of 1").waitFor();
      await page.reload();
      await page.getByRole("button", { name: "Approve West Bay", exact: true }).waitFor();
      expect(await pressed("Approve West Bay")).toBe("true");
      await press(page, "Exclude Northfield Transit", quint);
      await saved.getByText("Northfield Transit · Excluded").waitFor();
      expect(await employer()).toBe("excluded");
      await page.getByRole("button", { name: /^Northfield Transit/u }).click();
      const record = page.getByRole("dialog", { name: "Northfield Transit" });
      expect(await record.getByRole("button", { name: "Exclude Northfield Transit" }).getAttribute("aria-pressed")).toBe("true");
      await record.getByRole("button", { name: "Exclude Northfield Transit" }).click();
      await saved.getByText("Northfield Transit · To review").waitFor();
      expect(await employer()).toBe("prospect");
      const listing = approvedPage(await (await fetch(origin + "/api/console/library/" + product + "?step=targets&decision=approved")).json());
      expect(listing.decisions).toEqual({ approved: 1, pending: 1 });
      const { record: reference, digest } = listing.items[0].review;
      const other = await fetch(origin + "/api/console/products/" + product + "/prospecting", {
        method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ op: "review", record: reference, digest, seen: "approved", decision: "skipped", reviewer }),
      });
      expect(other.status).toBe(200);
      await press(page, "Exclude West Bay", quint);
      await page.getByRole("alert").getByText("This decision changed after you opened the list").waitFor();
      expect(await pressed("Skip West Bay")).toBe("true");
      expect(await pressed("Exclude West Bay")).toBe("false");
      await employ("relationship");
      await page.reload();
      await rows.first().getByText("Existing relationship").waitFor();
      expect(await page.getByRole("button", { name: "Approve Northfield Transit", exact: true }).count()).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    } finally {
      await browser.close();
    }
  });
}, 180_000);
