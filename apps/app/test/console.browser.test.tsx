// spec/app/index.md, "Story: See what every project needs today"
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createApi } from "../src/console/api.ts";
import { Console } from "../src/console/Console.tsx";
import { ProjectLibrary } from "../src/console/ProjectLibrary.tsx";
import { openStore } from "../src/console/store.ts";
import "../src/main.css";
import { consoleFetch } from "./support/console-fetch.ts";
import { projects } from "./support/console-fixture.ts";

let server: ReturnType<typeof consoleFetch>;
let opened: { root: Root; container: HTMLElement; stop: AbortController } | undefined;

function close() {
  opened?.stop.abort();
  opened?.root.unmount();
  opened?.container.remove();
  opened = undefined;
}

beforeEach(async () => {
  server = consoleFetch();
  vi.stubGlobal("fetch", server.fetch);
  await page.viewport(1440, 900);
});
afterEach(() => {
  close();
  vi.unstubAllGlobals();
  location.hash = "";
  document.documentElement.classList.remove("dark", "light");
});

function open(hash = "#/") {
  close();
  location.hash = hash;
  const container = document.body.appendChild(document.createElement("div"));
  const stop = new AbortController();
  const root = createRoot(container);
  opened = { root, container, stop };
  root.render(<Console store={openStore(createApi(), stop.signal)} />);
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const link = (name: string) => page.getByRole("link", { name, exact: true });
const row = (name: string) => page.getByRole("article", { name, exact: true });
const sent = (path: string) => server.calls.filter(call => call.path === path).map(call => call.body);
const drafts = "/api/pipeline/field-notes/drafts";
const project = "/api/pipeline/field-notes";
async function linked(name: string, story: string, quint: string) {
  const control = button(name);
  await expect.element(control).toHaveAttribute("data-story", story);
  await expect.element(control).toHaveAttribute("data-quint", quint);
}

it("shows what each project waits for, where to go next and nothing private", async () => {
  open();
  await expect.element(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect.element(page.getByText("Simulation", { exact: true })).toHaveAttribute("data-quint", "ledgerLabel");
  await expect.element(page.getByText("Live", { exact: true })).not.toBeInTheDocument();
  const today = page.getByRole("region", { name: "Projects today" });
  await expect.element(today.getByText("Read and approve the prepared emails. 2 waiting.")).toBeVisible();
  await expect.element(today.getByText("Nothing waits for you")).toBeVisible();
  expect(today.element().textContent).not.toMatch(/Rowan|Sam|checklist before Friday/u);
  await expect.element(today.getByRole("link", { name: "3 to approve" })).toHaveAttribute("data-quint", "needsPerson");
  await today.getByRole("link", { name: "3 to approve" }).click();
  await expect.element(row("Noor Ellis")).toBeVisible();
  expect(location.hash).toBe("#/inbox/field-notes/approve");
});

it("keeps the other projects usable when one cannot be read and says so in plain words", async () => {
  const [first, second] = projects().projects;
  server.setList({ projects: [first, { ...second, error: "This project could not be read." }] });
  open();
  await expect.element(page.getByRole("alert").getByText("This project could not be read.", { exact: false })).toBeVisible();
  await expect.element(page.getByRole("link", { name: "3 to approve" })).toBeVisible();
  server.answers.set("/api/pipeline", () => { throw new TypeError("offline"); });
  await button("Refresh").first().click();
  await expect.element(page.getByText("The console stopped. Start it again with pnpm console, then refresh.")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "3 to approve" })).toBeVisible();
  server.answers.clear();
  await button("Try again").click();
  await expect.element(page.getByText("The console stopped.", { exact: false })).not.toBeInTheDocument();
});

it("starts an empty ledger with one way to add a project", async () => {
  server.setList({ projects: [], operator: null });
  open();
  await expect.element(page.getByText("No projects yet")).toBeVisible();
  await link("Add a project").click();
  await expect.element(page.getByRole("heading", { name: "Setup" })).toBeVisible();
});

// spec/engine/index.md, "Story: Freeze and isolate products"
it("pauses one project and stops everything with a reason, and keeps the holding choices open", async () => {
  open("#/project/field-notes/segments");
  await linked("Pause project", 'spec/engine/index.md, "Story: Freeze and isolate products"', "operational");
  await button("Pause project").click();
  await page.getByLabelText("Pause this project? Say why.").fill("Offer changed");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("This project is paused.", { exact: false })).toBeVisible();
  expect(sent("/api/pipeline/hold")).toEqual([{ op: "pause", reason: "Offer changed", project: "field-notes" }]);
  const fleet = row("Fleet teams");
  await expect.element(fleet.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expect.element(fleet.getByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  await link("Companies 2").click();
  await expect.element(row("Northfield Transit").getByRole("button", { name: "Set aside" })).toBeVisible();
  await button("Stop everything").click();
  await page.getByLabelText("Stop every project now? Say why.").fill("Check a complaint");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Everything is stopped by maya", { exact: false })).toBeVisible();
});

// spec/app/index.md, "Story: Work one project from research to results"
// spec/engine/index.md, "Story: Run a local prospecting pipeline"
it("approves, focuses, edits and turns off a segment", async () => {
  open("#/project/field-notes/segments");
  const yards = row("Rental yards");
  await yards.getByRole("button", { name: "Approve" }).click();
  await expect.element(yards.getByText("Approved", { exact: true })).toBeVisible();
  await yards.getByRole("button", { name: "Focus on this" }).click();
  await expect.element(yards.getByText("In focus. Other segments wait")).toBeVisible();
  await yards.getByRole("button", { name: "Edit" }).click();
  await expect.element(page.getByLabelText("Name", { exact: true })).toHaveFocus();
  await page.getByLabelText("Follow-up pitch").fill("One yard saved an hour a day.");
  await page.getByLabelText("Follow-up ask").fill("Worth a look?");
  await button("Save segment").click();
  await expect.element(yards.getByRole("button", { name: "Edit" })).toHaveFocus();
  await yards.getByRole("button", { name: "Turn off" }).click();
  await expect.element(yards.getByText("Off", { exact: true })).toBeVisible();
  expect(sent(project).map(body => [body.op, body.status])).toEqual([["decide", "approved"], ["decide", "focused"], ["segment", undefined], ["decide", "disabled"]]);
  expect(sent(project)[2]?.followup).toEqual({ pitch: "One yard saved an hour a day.", ask: "Worth a look?" });
});

it("adds several companies, sets one aside and says exactly why another is held", async () => {
  open("#/project/field-notes/companies");
  await expect.element(row("Lakeside Freight").getByText("Wait 14 days between contacts at one company. Next try 15 Mar", { exact: false })).toBeVisible();
  await button("Add several").click();
  await page.getByLabelText("One company per line").fill("Hill Works | hillworks.example | 70 | 60 | https://hillworks.example/jobs\nWest Bay | WestBay.example | 40 | 30 | Trade show");
  await button("Add companies").click();
  await expect.element(page.getByText("2 companies added.")).toBeVisible();
  expect(sent(project)[0]?.rows).toMatchObject([{ domain: "hillworks.example", value: 70, segment: "fleet" }, { domain: "westbay.example", evidence: "Trade show" }]);
  await row("Northfield Transit").getByRole("button", { name: "Set aside" }).click();
  await expect.element(page.getByText("Northfield Transit is set aside. Nobody there will be contacted.")).toBeVisible();
});

it("clears a buyer and writes an opening sentence from a page already on file", async () => {
  open("#/project/field-notes/people");
  await expect.element(row("Kit Marsh").getByText("No verified address")).toBeVisible();
  await expect.element(row("Ash Vale").getByRole("button")).not.toBeInTheDocument();
  await row("Noor Ellis").getByRole("button", { name: "Set role" }).click();
  await page.getByRole("combobox", { name: "Role in the decision" }).selectOptions("approver");
  await page.getByLabelText("Evidence").fill("Team page, https://lakeside.example/team");
  await button("Save role").click();
  await row("Rowan Day").getByRole("button", { name: "Opening sentence" }).click();
  await expect.element(page.getByLabelText("Public page it comes from")).toHaveValue("https://northfield.example/team");
  await page.getByRole("textbox", { name: "Opening sentence" }).fill("Your team posted two depot roles this week.");
  await button("Save sentence").click();
  await expect.element(page.getByText("Opening sentence saved.")).toBeVisible();
  expect(sent(project)).toMatchObject([{ op: "buyer", contactId: "noor", authority: "approver" }, { op: "opener", contactId: "rowan", source: "https://northfield.example/team" }]);
});

// spec/app/index.md, "Story: Approve messages and answer replies"
it("previews the exact emails, then prepares only those drafts", async () => {
  open("#/project/field-notes/email");
  await expect.element(page.getByText("2 people still to get a first email.", { exact: false })).toBeVisible();
  await linked("Preview 1 email", 'spec/app/index.md, "Story: Approve messages and answer replies"', "approvalReady");
  await button("Preview 1 email").click();
  const exact = row("Email to Rowan Day");
  await expect.element(exact.getByText("rowan@northfield.example", { exact: false })).toBeVisible();
  await expect.element(exact.getByText("Reply STOP to opt out.", { exact: false })).toBeVisible();
  expect(sent(drafts)).toEqual([]);
  await button("Prepare 1 draft").click();
  await expect.element(page.getByText("Drafts are in the inbox, ready to approve.")).toBeVisible();
  expect(sent(drafts)).toEqual([{ action: "create", contactIds: ["rowan"], preview: "c".repeat(64) }]);
  await expect.element(page.getByText("Nobody is ready for an email")).toBeVisible();
});

it("clears several messages by keyboard and leaves the held post in place", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await expect.element(row("Noor Ellis").getByText("Field Notes keeps inspection records", { exact: false })).toBeVisible();
  await userEvent.keyboard("a");
  await expect.element(row("Kit Marsh")).toHaveFocus();
  await userEvent.keyboard("s");
  const why = page.getByLabelText("Why");
  await expect.element(why).toHaveFocus();
  await why.fill("as a wrong person");
  await userEvent.keyboard("{Enter}");
  await expect.element(row("Drew Lane")).toHaveFocus();
  await expect.element(row("Drew Lane").getByText("No account chosen")).toBeVisible();
  await userEvent.keyboard("a");
  const held = row("fleet-pilot");
  await expect.element(held).toHaveFocus();
  await expect.element(held.getByRole("note", { name: "Not part of the post" }).getByText("Needs Legal Review: yes, pricing line", { exact: false })).toBeVisible();
  await userEvent.keyboard("a");
  await expect.element(held.getByRole("button", { name: "Approve" })).toHaveAttribute("aria-disabled", "true");
  expect(sent(drafts).map(body => [body.action, body.actionId])).toEqual([["approve", "prospect-noor"], ["skip", "prospect-kit"], ["approve", "prospect-drew-2"]]);
  expect(sent(drafts)[0]).toMatchObject({ subject: "Field Notes for Lakeside Freight", body: server.views["field-notes"]?.drafts.find(item => item.actionId === "prospect-noor")?.body });
  expect(sent(drafts)[1]?.reason).toBe("as a wrong person");
});

it("moves with j and k and does not act while someone types", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await userEvent.keyboard("j");
  await expect.element(row("Kit Marsh")).toHaveFocus();
  await userEvent.keyboard("k");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await button("Edit").click();
  await page.getByRole("textbox", { name: "Opening sentence" }).fill("a kind sentence, just as it is");
  await button("Save as a new draft").click();
  await expect.element(page.getByText("A new draft is ready to read.")).toBeVisible();
  expect(sent(drafts)).toMatchObject([{ action: "edit", actionId: "prospect-noor", opener: "a kind sentence, just as it is" }]);
});

it("reads a reply, marks it answered with a next step and shows the comment that waits", async () => {
  open("#/inbox/field-notes/reply/reply-sam");
  const reply = row("Sam Reed");
  await expect.element(reply.getByText("Can you send the checklist before Friday?", { exact: false })).toBeVisible();
  await expect.element(reply.getByText("desk@fieldnotes.example", { exact: true })).toBeVisible();
  await linked("Mark answered", 'spec/app/index.md, "Story: Approve messages and answer replies"', "replyWaits");
  await button("Mark answered").click();
  await page.getByLabelText("Next step").fill("Send the checklist");
  await userEvent.keyboard("{Enter}");
  await expect.element(row("Wren Hale")).toHaveFocus();
  await userEvent.keyboard("j");
  await expect.element(row("Public comment")).toHaveFocus();
  expect(sent(project)).toMatchObject([{ op: "followup", contactId: "sam", owner: "maya", next: "Send the checklist", status: "open" }]);
  await expect.element(row("Public comment").getByText("Yes. Notes sync when you are back online.")).toBeVisible();
});

it("records each of the three outcomes of sending by hand", async () => {
  open("#/inbox/field-notes/click");
  await link("Drew Lane Email Field Notes for West Bay").click();
  for (const [answer, label, evidence] of [["I sent it", "Link to it, or the receipt", "https://mail.fieldnotes.example/sent/1"]] as const) {
    await button("Say what happened").click();
    await expect.element(page.getByRole("group", { name: "What happened" })).toHaveFocus();
    await button("Not sure").click();
    await expect.element(page.getByText("Do not send it again.", { exact: false })).toBeVisible();
    await button("I did not send it").click();
    await expect.element(page.getByText("This message is closed.", { exact: false })).toBeVisible();
    await button(answer).click();
    await page.getByLabelText(label).fill(evidence);
    await button("Save").click();
  }
  await expect.poll(() => sent(drafts)).toEqual([{ action: "report", actionId: "mail-ready", answer: "sent", evidence: "https://mail.fieldnotes.example/sent/1" }]);
  await link("Sent 2").click();
  await expect.element(page.getByRole("list").getByRole("link", { name: /Drew Lane/u })).toBeVisible();
});

it("asks for a name before anyone can decide, and keeps typed text when a save fails", async () => {
  server.setList({ operator: null });
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis").getByRole("link", { name: "Add your name to decide" })).toBeVisible();
  await expect.element(button("Approve")).not.toBeInTheDocument();
  await link("Add your name to decide").click();
  await page.getByLabelText("Short name").fill("maya");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Reviewing as maya.")).toBeVisible();
  location.hash = "#/project/field-notes/people";
  await row("Rowan Day").getByRole("button", { name: "Next step" }).click();
  const next = page.getByLabelText("Next step");
  await next.fill("Call the depot");
  server.answers.set(project, () => Response.json({ error: "Someone else changed this project. Refresh, then try again." }, { status: 409 }));
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("form", { name: "Next step with Rowan Day" }).getByRole("alert").getByText("Someone else changed this project.", { exact: false })).toBeVisible();
  await expect.element(next).toHaveValue("Call the depot");
});

// spec/app/index.md, "Story: Set up projects, accounts and domains"
it("adds a project and an account, and checks only the project's own domain on request", async () => {
  open("#/setup/field-notes");
  await expect.element(page.getByText("Signed in", { exact: false })).toBeVisible();
  await button("Add a project").click();
  for (const [label, value] of [["Name", "Tide Tables"], ["Website", "https://tidetables.example"], ["Offer", "Tide charts for small ports"], ["Who it is for", "Harbor masters"], ["Goal", "5 pilots by June"], ["Places", "Lisbon, Porto"]] as const) {
    await page.getByRole("form", { name: "Add a project" }).getByLabelText(label, { exact: true }).fill(value);
  }
  await page.getByRole("form", { name: "Add a project" }).getByRole("button", { name: "Add project" }).click();
  await expect.element(page.getByText("Tide Tables is added.")).toBeVisible();
  expect(sent("/api/pipeline")).toEqual([{ name: "Tide Tables", url: "https://tidetables.example", offer: "Tide charts for small ports", audience: "Harbor masters", goal: "5 pilots by June", markets: ["Lisbon", "Porto"] }]);
  await button("Add an account").click();
  await page.getByLabelText("Short ID").fill("fleet-linked");
  await page.getByRole("combobox", { name: "Channel" }).selectOptions("linkedin");
  await page.getByLabelText("Address or handle").fill("fieldnotes-demo");
  await button("Save account").click();
  await expect.element(page.getByText("LinkedIn · Social · fleet-linked")).toBeVisible();
  await expect.element(page.getByText("desk@fieldnotes.example · Email · Domain email · fleet-mail")).toBeVisible();
  await page.getByRole("region", { name: "Accounts" }).getByRole("button", { name: "Edit" }).first().click();
  await expect.element(page.getByRole("combobox", { name: "Type of account" })).toHaveValue("domain_email");
  await page.getByRole("combobox", { name: "Type of account" }).selectOptions("google_workspace");
  await page.getByLabelText("Label", { exact: true }).fill("Launch desk");
  await button("Save account").click();
  expect(sent(project + "/accounts")).toMatchObject([{ id: "fleet-linked", accountType: "social", label: null, notes: null },
    { id: "fleet-mail", accountType: "google_workspace", label: "Launch desk" }]);
  const domains = page.getByRole("region", { name: "Domains" });
  await expect.element(domains.getByText("A free mailbox. Its provider manages the records.")).toBeVisible();
  expect(domains.getByRole("button").elements()).toHaveLength(1);
  await domains.getByRole("button", { name: "Check now" }).click();
  await domains.getByRole("button", { name: "Show records" }).click();
  await expect.element(page.getByRole("complementary", { name: "Records for fieldnotes.example" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(domains.getByRole("button", { name: "Show records" })).toHaveFocus();
  await expect.element(page.getByText("pnpm gtm mcp --project field-notes")).toBeVisible();
});

// spec/app/index.md, "A domain check covers only the project's own domains"
it("checks each own domain once on the first visit to a live project, and leaves a simulation alone", async () => {
  const list = projects();
  server.setList({ simulated: false, projects: list.projects.map(item => ({ ...item, simulated: false })) });
  open("#/setup/field-notes");
  await expect.element(page.getByText("Live", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Domains" }).getByText("Needs records · C")).toBeVisible();
  await expect.element(button("Check again")).toBeVisible();
  expect(sent(project + "/domains")).toEqual([{ domain: "fieldnotes.example" }]);
  await button("Refresh").first().click();
  await expect.element(button("Refresh").first()).toBeVisible();
  expect(sent(project + "/domains")).toHaveLength(1);
});

// spec/engine/index.md, "Story: Publish social posts"
it("shows posts without internal lines, and results with what early users said", async () => {
  open("#/project/field-notes/posts");
  const post = row("x post");
  await expect.element(post.getByText("Inspection notes that stay with the van.")).toBeVisible();
  await expect.element(post.getByRole("note").getByText("Target: public", { exact: false })).toBeVisible();
  await expect.element(row("Walkaround cut")).toBeVisible();
  await expect.element(row("Walkaround cut").getByText("The file is not on this computer.")).toBeVisible();
  await expect.element(row("Van card").getByRole("img", { name: "Van card" })).toBeInTheDocument();
  await expect.element(row("Van card").getByText("The file is not on this computer.")).not.toBeInTheDocument();
  location.hash = "#/project/field-notes/results";
  await expect.element(page.getByRole("table", { name: "By segment" })).toBeVisible();
  await expect.element(page.getByText("1 joined. 1 left within 60 seconds.")).toBeVisible();
});

// spec/app/index.md, "Copied threads wait beside replies"
const inbox = project + "/inbox";
const names = () => page.getByRole("region", { name: "Inbox" }).getByRole("listitem").elements().map(node => node.querySelector(".font-medium")?.textContent);
const pick = (label: string, value: string) => page.getByRole("combobox", { name: label, exact: true }).selectOptions(value);
const undoable = 'spec/app/index.md, "Story: Approve messages and answer replies"';

it("keeps copied threads beside replies, finds them by status, channel and words, and undoes a move", async () => {
  open("#/inbox/field-notes/reply");
  await expect.element(row("Lee North")).toHaveFocus();
  await expect.element(link("Replies 5")).toBeVisible();
  expect(names()).toEqual(["Lee North", "Noa Finch", "Sam Reed", "Wren Hale", "Public comment"]);
  for (const [status, found] of [["waiting", ["Mika Frost"]], ["seen", ["Ola Berg"]], ["closed", ["Ivo Lund"]], ["hot_update", ["Wren Hale"]]] as const) {
    await pick("Status", status);
    expect(names()).toEqual(found);
  }
  await pick("Status", "all");
  await pick("Channel", "Email");
  expect(names()).toEqual(["Lee North", "Sam Reed", "Ivo Lund"]);
  await pick("Channel", "");
  await page.getByRole("searchbox", { name: "Search" }).fill("offline mode");
  await expect.poll(names).toEqual(["Noa Finch"]);
  await page.getByRole("searchbox", { name: "Search" }).fill("");
  await pick("Status", "reply");
  await page.getByRole("link", { name: /^Noa Finch/u }).click();
  await expect.element(row("Noa Finch")).toHaveFocus();
  await linked("Mark seen", undoable, "threadList");
  await userEvent.keyboard("e");
  await expect.element(row("Sam Reed")).toHaveFocus();
  await linked("Undo", undoable, "threadList");
  await button("Undo").click();
  await expect.element(page.getByText("The thread moved back.")).toBeVisible();
  await expect.element(row("Noa Finch")).toBeVisible();
  await expect.element(button("Undo")).not.toBeInTheDocument();
  await page.getByRole("link", { name: /^Wren Hale/u }).click();
  await expect.element(row("Wren Hale")).toHaveFocus();
  await userEvent.keyboard("w");
  await expect.element(page.getByRole("status").getByText("Waiting on them.")).toBeVisible();
  expect(sent(inbox)).toEqual([{ op: "status", id: "pull", status: "seen" }, { op: "status", id: "pull", status: "needs_reply" }, { op: "status", id: "hall", status: "waiting_on_them" }]);
});

it("edits and copies a suggested reply without sending, and opens only web links", async () => {
  const copies: string[] = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(text => { copies.push(text); return Promise.resolve(); });
  open("#/inbox/field-notes/reply/pull");
  const thread = row("Noa Finch");
  await expect.element(thread.getByRole("link", { name: "github.com/fieldnotes/van-notes@0123456" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect.element(thread.getByRole("link", { name: "github.com/fieldnotes/van-notes#12" })).toHaveAttribute("title", "https://github.com/fieldnotes/van-notes/pull/12");
  await expect.element(thread.getByRole("link", { name: "@noa-finch" })).toHaveAttribute("href", "https://github.com/noa-finch");
  await expect.element(thread.getByText("Not a page: javascript:alert(1)", { exact: false })).toBeVisible();
  expect(thread.element().querySelectorAll('a[href^="javascript"]')).toHaveLength(0);
  await expect.element(thread.getByText("URL:", { exact: false })).not.toBeInTheDocument();
  const reply = page.getByRole("textbox", { name: "Suggested reply" });
  await reply.fill("we answer each question today");
  await button("Copy reply").click();
  await button("Save draft").click();
  await expect.element(page.getByText("Reply saved as a draft.")).toBeVisible();
  await expect.element(button("Save draft")).not.toBeInTheDocument();
  expect(copies).toEqual(["we answer each question today"]);
  expect(sent(inbox)).toEqual([{ op: "draft", id: "pull", text: "we answer each question today" }]);
});

// spec/engine/index.md, "Story: Attribute replies and honor opt-outs"
it("asks twice before a stop, and undo moves the thread back but keeps the stop", async () => {
  open("#/inbox/field-notes/reply/hall");
  await linked("They asked to stop", 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"', "threadStop");
  await button("They asked to stop").click();
  await expect.element(page.getByRole("group", { name: "Stop writing to Wren Hale" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("They asked to stop")).toHaveFocus();
  expect(sent(inbox)).toEqual([]);
  await button("They asked to stop").click();
  await button("Yes, stop for good").click();
  await expect.element(page.getByRole("status").getByText("but the stop stays.", { exact: false })).toBeVisible();
  await button("Undo").click();
  await expect.element(page.getByText("The stop stays, so nobody writes to this person again.", { exact: false })).toBeVisible();
  const wren = row("Wren Hale");
  await expect.element(wren.getByText("On the stop list. Do not write to them again.")).toBeVisible();
  await expect.element(wren.getByRole("textbox")).not.toBeInTheDocument();
  await pick("Status", "closed");
  expect(names()).toContain("Wren Hale");
  expect(sent(inbox)).toEqual([{ op: "stop", id: "hall" }, { op: "status", id: "hall", status: "hot_update" }]);
  location.hash = "#/inbox/field-notes/reply/off";
  await expect.element(row("Lee North").getByText("lee@north-arcade.example is not on the stop list yet.", { exact: false })).toBeVisible();
  await expect.element(button("Confirm the stop")).toBeVisible();
  await expect.element(button("Not a stop")).toBeVisible();
});

it("asks twice before a stop on a public comment", async () => {
  open("#/inbox/field-notes/reply/comment-1");
  await button("They asked to stop").click();
  await button("Cancel").click();
  const path = "/api/console/products/field-notes/meta/triage/comment-1/dismiss";
  expect(sent(path)).toEqual([]);
  await button("They asked to stop").click();
  await button("Yes, stop for good").click();
  await expect.poll(() => sent(path)).toMatchObject([{ suppressAuthor: true, reviewer: "maya" }]);
});

// spec/app/index.md, "Activity shows copied mail and posts"
it("shows copied mail and posts with filters, reach and freshness, and moves one to Replies", async () => {
  open("#/inbox/field-notes/activity");
  await expect.element(row("pia@quay.example")).toBeVisible();
  expect(names()).toEqual(["pia@quay.example", "@fieldnotes", "press@news.example"]);
  const fresh = page.getByRole("note", { name: "How fresh the copies are" });
  await expect.element(fresh.getByText("Email copied 10 Mar, 14:55 UTC")).toBeVisible();
  await expect.element(fresh.getByText("X was last copied 10 Mar, 06:00 UTC")).toBeVisible();
  await expect.element(fresh.getByText("Discord was never copied")).toBeVisible();
  await expect.element(page.getByText("Published · Social · 4,200 views · 128 likes", { exact: false })).toBeVisible();
  await pick("Direction", "sent");
  expect(names()).toEqual(["@fieldnotes", "press@news.example"]);
  await pick("Account type", "domain_email");
  expect(names()).toEqual(["press@news.example"]);
  await pick("Account type", "");
  await pick("Direction", "received");
  await row("pia@quay.example").getByRole("button", { name: "Move to needs reply" }).click();
  await expect.element(page.getByText("Moved to Replies.")).toBeVisible();
  await expect.element(row("pia@quay.example").getByRole("textbox", { name: "Suggested reply" })).toBeVisible();
  expect(location.hash).toBe("#/inbox/field-notes/reply/moved");
  expect(sent(inbox)).toEqual([{ op: "move", id: "ask" }]);
  await link("Activity").click();
  await expect.element(row("pia@quay.example").getByRole("link", { name: "Open it in Replies" })).toHaveAttribute("href", "#/inbox/field-notes/reply/moved");
});

it("closes the message with the button or Escape, widens the list and opens it again", async () => {
  open("#/inbox/field-notes/activity/post");
  await expect.element(row("@fieldnotes")).toHaveFocus();
  const list = page.getByRole("region", { name: "Inbox" }).getByRole("list");
  const narrow = list.element().getBoundingClientRect().width;
  await button("Close message").click();
  await expect.element(page.getByRole("article")).not.toBeInTheDocument();
  expect(list.element().getBoundingClientRect().width).toBeGreaterThan(narrow * 2);
  await expect.element(page.getByRole("link", { name: /^@fieldnotes/u })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(row("@fieldnotes")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("article")).not.toBeInTheDocument();
  await userEvent.keyboard("j");
  await expect.element(row("press@news.example")).toBeVisible();
});

it("offers practice threads only in an empty simulation", async () => {
  open("#/inbox/harbor-desk/reply");
  await button("Add practice threads").click();
  await expect.element(row("Lee North")).toBeVisible();
  expect(sent("/api/pipeline/harbor-desk/inbox")).toEqual([{ op: "practice" }]);
});

const screens = ["#/", "#/project/field-notes/segments", "#/project/field-notes/companies", "#/project/field-notes/people", "#/project/field-notes/warm-up",
  "#/project/field-notes/email", "#/project/field-notes/results", "#/project/field-notes/posts", "#/inbox/field-notes/approve/prospect-noor", "#/inbox/field-notes/reply", "#/inbox/field-notes/reply/pull", "#/inbox/field-notes/activity", "#/inbox/field-notes/activity/ask",
  "#/setup/field-notes"];
it("fits a phone on every screen and keeps every target large enough", async () => {
  await page.viewport(390, 844);
  open();
  await expect.element(page.getByRole("heading", { name: "Today" })).toBeVisible();
  for (const hash of screens) {
    location.hash = hash;
    await expect.element(page.getByRole("main").getByRole("heading").first()).toBeVisible();
    expect({ hash, width: document.documentElement.scrollWidth }).toEqual({ hash, width: 390 });
    const small = page.getByRole("button").elements().filter(node => node.tagName === "BUTTON" && node.getBoundingClientRect().height > 0 && node.getBoundingClientRect().height < 36);
    expect(small.map(node => node.textContent)).toEqual([]);
  }
});

it("goes from the phone list to one message and back", async () => {
  await page.viewport(390, 844);
  open("#/inbox/field-notes/approve");
  await expect.element(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await expect.element(row("Noor Ellis")).not.toBeInTheDocument();
  await page.getByRole("link", { name: /^Noor Ellis/u }).click();
  await expect.element(row("Noor Ellis")).toBeVisible();
  await link("Back").click();
  await expect.element(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
});

// spec/app/index.md, "Story: Browse the workspace"
it("opens the local library by product and keeps the previous project out of its list", async () => {
  close();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  opened = { root, container, stop: new AbortController() };
  const shelves = ["studio", "press"].map(product => ({
    product, name: product.toUpperCase(), url: "https://" + product + ".example/", description: "Private notes for " + product,
    total: 1, sections: [{ section: "Research", total: 1 }],
  }));
  for (const item of shelves) {
    root.render(<ProjectLibrary projects={shelves} />);
    const link = page.getByRole("link", { name: item.name, exact: true });
    await expect.element(link).toHaveAttribute("href", "?library=" + item.product);
    await expect.element(link).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(link).toHaveAttribute("data-quint", "open");
    root.render(<ProjectLibrary projects={shelves} selected={item} initial={{
      product: item.product, total: 1, items: [{
        id: 1, section: "Research", source: "Notebook", title: item.product + " report", path: "intro.txt",
        format: "text", digest: "a".repeat(64), bytes: 42, inline: "Research notes",
        detail: {
          angle: "media", priority: "P1", flagged: 0, status: "", owner: "", due: "", ir: 0,
          summary: "Weekly reviews", template: "", hold: "Verify route", dependency: "",
        },
      }],
    }} />);
    await expect.element(page.getByRole("heading", { level: 1, name: item.name })).toBeVisible();
    const selector = page.getByRole("combobox", { name: "Project", exact: true });
    await expect.element(selector).toHaveValue(item.product);
    await expect.element(selector).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(selector).toHaveAttribute("data-quint", "open");
    for (const candidate of shelves) {
      await expect.element(selector.getByRole("option", { name: candidate.name })).toHaveAttribute("value", candidate.product);
    }
    const report = page.getByRole("button", { name: new RegExp(item.product + " report", "u") });
    await expect.element(report).toBeVisible();
    await expect.element(report.getByText("Verify route")).toBeVisible();
    await report.click();
    const download = page.getByRole("link", { name: "Download" });
    await expect.element(download).toHaveAttribute("href", "/api/console/library/" + item.product + "/1/download");
    await expect.element(download).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(download).toHaveAttribute("data-quint", "open");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Next" })).toBeDisabled();
    await expect.element(page.getByRole("link", { name: "All projects" })).toHaveAttribute("data-quint", "home");
    await expect.element(page.getByRole("link", { name: "Open console" })).toHaveAttribute("href", "./#/project/" + item.product + "/segments");
    expect(container.textContent).not.toContain(item === shelves[0] ? "press report" : "studio report");
  }
  const dashboard = {
    asOf: "2026-06-18", notes: { fit: "Proposals", targets: "Research", outreach: "Planning" },
    resources: { fit: ["brief.txt"], targets: [], outreach: [] }, sources: [{ id: 1, path: "brief.txt" }],
    angles: [{ angle: "media", targets: 7, outreach: 2 }], flagged: 3, ir: 1, parked: 1,
    priorities: ["P1", "P2"], statuses: ["parked", "proposed"], owners: ["Producer"],
    segments: ["Editors", "Reviewers"].map(name => ({
      slug: name.toLowerCase(), name, angle: "media", fit: "Hypothesis", rationale: "Repeat work", gap: "Prove weekly use",
      experiment: "Test presets for " + name, measure: "Second visit in a week", target: "Studio teams",
      query: name, sources: ["brief.txt"], owner: "Producer",
    })),
  };
  const initial = { product: "studio", items: [], total: 0, dashboard };
  const renderStep = (step: "fit" | "targets" | "outreach" | "files") => root.render(
    <ProjectLibrary key={step} projects={shelves} selected={shelves[0]} initial={initial} filters={{ step }} />,
  );
  const bound = async (locator: ReturnType<typeof page.getByRole>) => {
    await expect.element(locator).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(locator).toHaveAttribute("data-quint", "open");
    return locator;
  };
  renderStep("fit");
  await expect.element(page.getByText("Test presets for Editors")).toBeVisible();
  const cards = page.getByRole("group", { name: "Market segments" });
  await expect.element(await bound(cards.getByRole("button", { name: /Editors/u }))).toHaveAttribute("aria-pressed", "true");
  await (await bound(cards.getByRole("button", { name: /Reviewers/u }))).click();
  await expect.element(cards.getByRole("button", { name: /Reviewers/u })).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByText("Test presets for Reviewers")).toBeVisible();
  await expect.element(page.getByRole("article")).toHaveFocus();
  const segment = await bound(page.getByRole("combobox", { name: "Market segment", exact: true }));
  await segment.selectOptions("editors");
  await expect.element(page.getByText("Test presets for Editors")).toBeVisible();
  await segment.selectOptions("reviewers");
  const next = await bound(page.getByRole("link", { name: "Find customers →", exact: true }));
  await expect.element(next).toHaveAttribute("href", "?library=studio&step=targets&segment=reviewers");
  const views = page.getByRole("navigation", { name: "Project views" });
  const outreach = await bound(views.getByRole("link", { name: /Outreach/u }));
  await expect.element(outreach).toHaveAttribute("href", "?library=studio&step=outreach&segment=reviewers");
  await expect.element(await bound(page.getByRole("link", { name: "Open console" }))).toHaveAttribute("href", "./#/project/studio/segments");
  const scope = {
    slug: "reviewers", group: "drafts" as const, templates: 1, references: 1, suggestions: 0,
    counts: { targets: 3, companies: 1, people: 1, plans: 2, drafts: 3, replies: 0, next: 1 },
  };
  root.render(<ProjectLibrary key="scope" projects={shelves} selected={shelves[0]} initial={{ ...initial, scope }}
    filters={{ step: "outreach", segment: "reviewers", group: "drafts" }} />);
  await expect.element(await bound(page.getByRole("combobox", { name: "Market segment", exact: true }))).toHaveValue("reviewers");
  await expect.element(page.getByText("Saved drafts 1 · Templates 1 · Draft references 1")).toBeVisible();
  const groups = page.getByRole("navigation", { name: "Segment records" });
  for (const [name, group] of [["Plans 2", "plans"], ["Drafts 3", "drafts"], ["Replies 0", "replies"], ["Next steps 1", "next"]]) {
    const tab = await bound(groups.getByRole("link", { name }));
    await expect.element(tab).toHaveAttribute("href", "?library=studio&step=outreach&segment=reviewers&group=" + group);
  }
  await expect.element(await bound(views.getByRole("link", { name: /Find customers/u })))
    .toHaveAttribute("href", "?library=studio&step=targets&segment=reviewers");
  await expect.element(await bound(views.getByRole("link", { name: /All files/u })))
    .toHaveAttribute("href", "?library=studio&step=files&segment=reviewers");
  for (const step of ["targets", "outreach", "files"] as const) {
    renderStep(step);
    const options = step === "targets" ? ["Market", "Priority", "Verification"]
      : step === "outreach" ? ["Market", "Owner", "Status", "Review"] : ["Collection"];
    for (const name of options) await bound(page.getByRole("combobox", { name, exact: true }));
    if (step !== "files") {
      const target = step === "targets";
      const link = await bound(page.getByRole("link", { name: target ? /People in the console/u : /Review replies in the console/u }));
      await expect.element(link).toHaveAttribute("href", target ? "./#/project/studio/people" : "./#/inbox/studio/reply");
    }
  }
});
