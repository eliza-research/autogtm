// spec/app/index.md, "Story: See what every project needs today"
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createApi } from "../src/console/api.ts";
import { Console } from "../src/console/Console.tsx";
import { openStore } from "../src/console/store.ts";
import "../src/main.css";
import { consoleFetch } from "./support/console-fetch.ts";
import { desk, fieldNotes, now, projects } from "./support/console-fixture.ts";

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
  document.documentElement.style.fontSize = "";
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
const box = (name: string) => page.getByRole("textbox", { name, exact: true });
const group = (name: string) => page.getByRole("region", { name, exact: true });
const inDialog = (title: string, name: string) => page.getByRole("dialog", { name: title, exact: false }).getByRole("button", { name, exact: true });
const show = (name: string) => row(name).getByRole("button", { expanded: false }).click();
const seen = (name: string) => expect.element(page.getByText(name, { exact: true }).first()).toBeVisible();
const sent = (path: string) => server.calls.filter(call => call.path === path).map(call => call.body);
const project = "/api/pipeline/field-notes", drafts = project + "/drafts", replies = project + "/reply", holds = "/api/pipeline/hold";
const comments = "/api/console/products/field-notes/meta/triage/comment-1";
const inboxStory = 'spec/app/index.md, "Story: Approve messages and answer replies"', releaseStory = 'spec/engine/index.md, "Story: Review an action before release"';
const post = "Inspection notes that stay with the van.";
const comeBack = () => { window.dispatchEvent(new Event("focus")); };
const refuseOnce = (path: string, error: string) => {
  server.answers.set(path, () => {
    server.answers.delete(path);
    return Response.json({ error }, { status: 409 });
  });
};
async function linked(name: string, story: string, quint: string) {
  const control = button(name);
  await expect.element(control).toHaveAttribute("data-story", story);
  await expect.element(control).toHaveAttribute("data-quint", quint);
}

it("shows what each project waits for, where to go next and nothing private", async () => {
  open();
  await expect.element(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect.element(page.getByText("Practice", { exact: true })).toBeVisible();
  const today = page.getByRole("region", { name: "Projects today" });
  await expect.element(today.getByRole("link", { name: "1 may have been sent" })).toHaveAttribute("data-quint", "needsPerson");
  await expect.element(today.getByRole("link", { name: "2 to answer" })).toBeVisible();
  await expect.element(today.getByRole("link", { name: "1 to send by hand" })).toBeVisible();
  await expect.element(today.getByText("Add who you want to reach.")).toBeVisible();
  await expect.element(today.getByText("Nothing waits for you.")).not.toBeInTheDocument();
  expect(today.element().textContent).not.toMatch(/Rowan|Sam|checklist before Friday/u);
  await today.getByRole("link", { name: "4 to approve" }).click();
  await expect.element(row("Noor Ellis")).toBeVisible();
  expect(location.hash).toBe("#/inbox/field-notes/approve");
});

it("opens the replies for a stop that waits there, and says what to do about a stranger's without a link", async () => {
  const none = fieldNotes(), [reply] = none.messages;
  if (!reply) throw new Error("The fixture has no reply");
  const stops = (stopsToConfirm: number) => ({ ...none.inbox, receipts: [], threads: [], triage: { ...none.inbox.triage, stopsToConfirm } });
  server.desks["field-notes"] = desk("harbor-desk");
  server.setView("field-notes", { drafts: [], inbox: stops(2), messages: [{ ...reply, id: "thread-drew", actionId: null, contactId: "drew", type: "stop", text: "Please stop.", answered: true }] });
  open();
  const today = page.getByRole("region", { name: "Projects today" });
  const listed = today.getByRole("link", { name: "Someone asked to stop and is not on the stop list yet." });
  const stranger = today.getByText("Someone asked to stop, but you cannot save that here. Ask your agent to put them on the stop list.");
  const calm = today.getByText("Nothing waits for you.");
  await expect.element(listed).toHaveAttribute("data-quint", "needsPerson");
  await expect.element(stranger).toBeVisible();
  await listed.click();
  expect(location.hash).toBe("#/inbox/field-notes/reply");
  await expect.element(page.getByRole("heading", { name: "Drew Lane asked to stop" })).toBeVisible();
  server.setView("field-notes", { messages: [], inbox: stops(1) });
  open();
  await expect.element(stranger).toBeVisible();
  expect(stranger.element().querySelector("a")).toBeNull();
  await expect.element(listed).not.toBeInTheDocument();
  await expect.element(calm).not.toBeInTheDocument();
  const inbox = page.getByRole("region", { name: "Inbox" });
  const told = inbox.getByText("Someone asked to stop, but you cannot save that here. Ask your agent to put them on the stop list.");
  const nothing = inbox.getByText("Nothing waits", { exact: false });
  for (const hash of ["#/inbox", "#/inbox/field-notes"]) {
    location.hash = hash;
    await expect.element(told).toBeVisible();
    await expect.element(nothing).not.toBeInTheDocument();
  }
  location.hash = "#/";
  server.setView("field-notes", { inbox: stops(0) });
  comeBack();
  await expect.element(calm).toBeVisible();
  await expect.element(stranger).not.toBeInTheDocument();
  location.hash = "#/inbox/field-notes";
  await expect.element(nothing).toBeVisible();
  await expect.element(told).not.toBeInTheDocument();
});

it("names a signed-out account until somebody signs in again", async () => {
  const [first, second] = projects().projects;
  if (!first || !second) throw new Error("The fixture has no projects");
  server.accounts["field-notes"] = [{ id: "fleet-x", channel: "x", sender: "fieldnotes", status: "ready", dailyCap: 4, warmupDay: 10, profile: "Field Notes",
    login: "needs-login", owner: "maya", vaultItem: "fieldnotes X", postalAddress: null }];
  server.setList({ projects: [{ ...first, signedOut: [{ id: "fleet-x", channel: "x", sender: "fieldnotes" }] }, second] });
  open();
  const lost = page.getByRole("region", { name: "Projects today" }).getByRole("link", { name: "fieldnotes on X is signed out" });
  await expect.element(lost).toHaveAttribute("data-quint", "needsPerson");
  await lost.click();
  await expect.element(row("X fieldnotes").getByText("fieldnotes X")).toBeVisible();
  await button("I signed in").click();
  await expect.element(row("X fieldnotes").getByText("Signed in")).toBeVisible();
  expect(sent(project + "/accounts")).toEqual([{ id: "fleet-x", channel: "x", sender: "fieldnotes", profile: "Field Notes", owner: "maya", vaultItem: "fieldnotes X", login: "ready",
    seen: JSON.stringify(["x", "fieldnotes", "Field Notes", "needs-login", "maya", "fieldnotes X", null]) }]);
  await link("Today").click();
  await expect.element(page.getByRole("region", { name: "Projects today" })).toBeVisible();
  await expect.element(lost).not.toBeInTheDocument();
});

it("keeps the other projects usable when one cannot be read, and says when the screen is old", async () => {
  const [first, second] = projects().projects;
  if (!first || !second) throw new Error("The fixture has no projects");
  const error = "This project could not be read.";
  server.setList({ projects: [{ ...first, error, paused: true }, { ...second, error }] });
  open();
  const today = page.getByRole("region", { name: "Projects today" });
  await expect.element(today.getByText(error)).toBeVisible();
  await expect.element(today.getByRole("listitem").first().getByText("Paused")).toBeVisible();
  expect(today.getByText(error).elements()).toHaveLength(1);
  server.setList({ projects: [first, { ...second, error }] });
  open();
  await expect.element(page.getByRole("alert").getByText(error)).toBeVisible();
  await expect.element(link("4 to approve")).toBeVisible();
  await expect.element(button("Refresh")).not.toBeInTheDocument();
  server.answers.set("/api/pipeline", () => { throw new TypeError("offline"); });
  comeBack();
  await expect.element(page.getByText("Not refreshed since", { exact: false })).toBeVisible();
  await button("Refresh").click();
  await expect.element(page.getByText("The console is not running. Start it again with pnpm console, then refresh.", { exact: false })).toBeVisible();
  await expect.element(link("4 to approve")).toBeVisible();
  server.answers.clear();
  await button("Refresh").click();
  await expect.element(page.getByText("The console is not running.", { exact: false })).not.toBeInTheDocument();
  await expect.element(page.getByText("Not refreshed since", { exact: false })).not.toBeInTheDocument();
});

it("reads a project even when the person comes back before the first list arrives", async () => {
  const release = server.wait("/api/pipeline");
  open("#/project/field-notes/people");
  await seen("Reading your projects");
  comeBack();
  release();
  await expect.element(row("Rowan Day")).toBeVisible();
});

it("names the open screen and starts a keyboard at its heading", async () => {
  open();
  await expect.element(page.getByRole("heading", { name: "Today" })).toBeVisible();
  for (const [name, title] of [["Setup", "Setup · AutoGTM"], ["Today", "Today · AutoGTM"]] as const) {
    await link(name).click();
    await expect.element(page.getByRole("heading", { name, exact: true })).toHaveFocus();
    expect(document.title).toBe(title);
  }
});

it("starts an empty ledger with one way to add a project", async () => {
  server.setList({ projects: [], operator: null });
  open();
  await expect.element(page.getByText("No projects yet")).toBeVisible();
  await link("Add a project").click();
  await expect.element(page.getByRole("form", { name: "Add a project" })).toBeVisible();
});

// spec/engine/index.md, "Story: Freeze and isolate products"
it("pauses one project and stops everything after one question, and keeps the holding choices open", async () => {
  open("#/project/field-notes/segments");
  await linked("Pause project", 'spec/engine/index.md, "Story: Freeze and isolate products"', "operational");
  await button("Pause project").click();
  await inDialog("Pause Field Notes?", "Cancel").click();
  expect(sent(holds)).toEqual([]);
  await button("Pause project").click();
  await inDialog("Pause Field Notes?", "Pause project").click();
  await seen("Field Notes is paused.");
  expect(sent(holds)).toEqual([{ op: "pause", project: "field-notes" }]);
  const fleet = row("Fleet teams");
  await show("Fleet teams");
  await expect.element(fleet.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expect.element(fleet.getByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  await link("Companies").click();
  await show("Northfield Transit");
  await expect.element(row("Northfield Transit").getByRole("button", { name: "Set aside" })).toBeVisible();
  server.answers.set(holds, () => { throw new TypeError("offline"); });
  await button("Stop everything").click();
  await inDialog("Stop every project now?", "Stop everything").click();
  await expect.element(page.getByRole("alert").getByText("Nothing was stopped. The console is not running.", { exact: false })).toBeVisible();
  server.answers.clear();
  await button("Stop everything").click();
  await inDialog("Stop every project now?", "Stop everything").click();
  await expect.element(group("Safety").getByText("Everything is stopped by maya", { exact: false })).toBeVisible();
  await button("Lift the stop").click();
  await inDialog("Lift the stop on every project?", "Lift the stop").click();
  await expect.element(group("Safety")).not.toBeInTheDocument();
  expect(sent(holds).slice(1)).toEqual([{ op: "lockdown" }, { op: "lockdown" }, { op: "unlock" }]);
});

it("notices a stop that somebody made in another window", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(button("Approve")).toBeVisible();
  server.setList({ lockdown: { reviewer: "ines", at: now } });
  comeBack();
  await expect.element(group("Safety").getByText("Everything is stopped by ines", { exact: false })).toBeVisible();
  await expect.element(row("Noor Ellis").getByText("Everything is stopped.")).toBeVisible();
  await expect.element(button("Approve")).not.toBeInTheDocument();
});

// spec/app/index.md, "Story: Work one project from research to results"
// spec/engine/index.md, "Story: Run a local prospecting pipeline"
it("approves, focuses, edits and turns off a segment", async () => {
  open("#/project/field-notes/segments");
  const yards = row("Rental yards");
  await expect.element(yards.getByText("Waits for your approval")).toBeVisible();
  await yards.getByRole("button", { name: "Approve" }).click();
  await expect.element(yards.getByText("In use", { exact: true })).toBeVisible();
  await yards.getByRole("button", { name: "Focus on this" }).click();
  await expect.element(yards.getByText("In focus. Other segments wait")).toBeVisible();
  await yards.getByRole("button", { name: "Edit" }).click();
  await expect.element(box("Name")).toHaveFocus();
  await box("Follow-up pitch").fill("One yard saved an hour a day.");
  await box("Follow-up ask").fill("Worth a look?");
  await button("Save segment").click();
  await expect.element(yards.getByRole("button", { name: "Edit" })).toHaveFocus();
  await yards.getByRole("button", { name: "Turn off" }).click();
  await expect.element(yards.getByText("Off", { exact: true })).toBeVisible();
  expect(sent(project).map(body => [body.op, body.status])).toEqual([["decide", "approved"], ["decide", "focused"], ["segment", undefined], ["decide", "disabled"]]);
  expect(sent(project)[2]?.followup).toEqual({ pitch: "One yard saved an hour a day.", ask: "Worth a look?" });
});

it("adds several companies, keeps the list when a save is refused, sets one aside and says why another is held", async () => {
  open("#/project/field-notes/companies");
  await expect.element(row("Lakeside Freight").getByText("Waits for approval")).toBeVisible();
  await show("Lakeside Freight");
  await expect.element(row("Lakeside Freight").getByText("Wait 14 days between contacts at one company. Next try 15 Mar.")).toBeVisible();
  await expect.element(row("Quarry Lines").getByText("Existing relationship")).toBeVisible();
  expect(page.getByRole("article").elements().map(node => node.getAttribute("aria-label"))).toEqual(["Lakeside Freight", "Northfield Transit", "Quarry Lines"]);
  await button("Add a company").click();
  for (const [label, value] of [["Company name", "Quarry"], ["Website domain", "https://www.quarry.example/about"], ["Evidence", "Trade show"]] as const) await box(label).fill(value);
  await button("Save company").click();
  await expect.element(page.getByRole("alert").getByText("Quarry Lines is already here. Edit it instead.")).toBeVisible();
  await button("Cancel").click();
  await button("Discard").click();
  await button("Add several").click();
  for (const [text, problem] of [
    ["Hill Works | hill works.example | 70 | 60 | Jobs", "Line 1 needs a domain such as company.example."],
    ["Hill Works | hillworks.example | 70 | 60 | Jobs\nHill | www.HillWorks.example | 1 | 1 | Jobs", "Line 2: hillworks.example is already on an earlier line."],
    ["Hill Works | hillworks.example | 70 | 60 | Jobs\nQuarry | quarry.example | 70 | 60 | Jobs", "Line 2: Quarry Lines is already here. Edit it instead."],
  ] as const) {
    await box("One company per line").fill(text);
    await button("Add companies").click();
    await expect.element(page.getByRole("alert").getByText(problem)).toBeVisible();
  }
  expect(sent(project)).toEqual([]);
  const lines = "Hill Works | hillworks.example | 70 | 60 | https://hillworks.example/jobs\nWest Bay | WestBay.example | 40 | 30 | Trade show";
  await box("One company per line").fill(lines);
  refuseOnce(project, "Hill Works is already on the list.");
  await button("Add companies").click();
  await expect.element(page.getByRole("alert").getByText("Hill Works is already on the list.", { exact: false })).toBeVisible();
  await expect.element(box("One company per line")).toHaveValue(lines);
  await button("Add companies").click();
  await seen("2 companies added.");
  expect(sent(project)[1]?.rows).toMatchObject([{ domain: "hillworks.example", value: 70, segment: "fleet" }, { domain: "westbay.example", evidence: "Trade show" }]);
  await show("Northfield Transit");
  await row("Northfield Transit").getByRole("button", { name: "Set aside" }).click();
  await seen("Northfield Transit is set aside. Nobody there will be contacted.");
  await expect.element(row("Northfield Transit").getByText("Do not contact")).toBeVisible();
});

it("clears a buyer, writes an opening sentence from a page already on file and plans nothing for a person who opted out", async () => {
  server.setView("field-notes", { followups: [{ contactId: "ash", owner: "office", due: "2027-03-12", next: "Call Ash back", status: "open" }] });
  open("#/project/field-notes/people");
  await expect.element(row("Kit Marsh").getByText("Waits for approval")).toBeVisible();
  await show("Ash Vale");
  await expect.element(row("Ash Vale").getByText("They asked to stop or are on the stop list.")).toBeVisible();
  await expect.element(row("Ash Vale").getByText("Call Ash back", { exact: false })).not.toBeInTheDocument();
  expect(row("Ash Vale").getByRole("button").elements()).toHaveLength(1);
  await show("Noor Ellis");
  await row("Noor Ellis").getByRole("button", { name: "Set role" }).click();
  await page.getByRole("combobox", { name: "Role in the decision" }).selectOptions("approver");
  await box("Evidence").fill("Team page, https://lakeside.example/team");
  await button("Save role").click();
  await seen("Noor Ellis's role is saved.");
  await show("Rowan Day");
  await row("Rowan Day").getByRole("button", { name: "Opening sentence" }).click();
  await expect.element(page.getByLabelText("Public page it comes from")).toHaveValue("https://northfield.example/team");
  await box("Opening sentence").fill("Your team posted two depot roles this week.");
  await button("Save sentence").click();
  await seen("Opening sentence saved.");
  await show("Drew Lane");
  await expect.element(row("Drew Lane").getByRole("button", { name: "Opening sentence" })).not.toBeInTheDocument();
  expect(sent(project)).toMatchObject([{ op: "buyer", contactId: "noor", authority: "approver" }, { op: "opener", contactId: "rowan", source: "https://northfield.example/team" }]);
});

it("asks before it throws typed words away, and throws nothing away without a yes", async () => {
  open("#/project/field-notes/people");
  await show("Rowan Day");
  await row("Rowan Day").getByRole("button", { name: "Next step" }).click();
  await box("Next step").fill("Call the depot");
  await link("Companies").click();
  await inDialog("Discard your changes?", "Keep editing").click();
  await expect.element(box("Next step")).toHaveValue("Call the depot");
  expect(location.hash).toBe("#/project/field-notes/people");
  await button("Cancel").click();
  await expect.element(button("Keep editing")).toHaveFocus();
  await button("Keep editing").click();
  await expect.element(box("Next step")).toHaveValue("Call the depot");
  await link("Companies").click();
  await inDialog("Discard your changes?", "Discard").click();
  await expect.element(row("Northfield Transit")).toBeVisible();
  expect(sent(project)).toEqual([]);
});

// spec/app/index.md, "Story: Approve messages and answer replies"
it("previews the exact emails, then prepares only those drafts", async () => {
  open("#/project/field-notes/email");
  await seen("2 people still to get a first email.");
  await linked("Preview 1 email", inboxStory, "approvalReady");
  await button("Preview 1 email").click();
  const exact = row("Email to Rowan Day");
  await expect.element(exact.getByText("rowan@northfield.example", { exact: false })).toBeVisible();
  await expect.element(exact.getByText("Reply STOP to opt out.", { exact: false })).toBeVisible();
  expect(sent(drafts)).toEqual([]);
  await button("Prepare 1 draft").click();
  await seen("Drafts are in the inbox, ready to approve.");
  expect(sent(drafts)).toEqual([{ action: "create", contactIds: ["rowan"], preview: "c".repeat(64) }]);
  await expect.element(page.getByText("still to get a first email", { exact: false })).toHaveFocus();
  await expect.element(page.getByText("See why", { exact: false })).not.toBeInTheDocument();
  await link("Read the draft").click();
  await expect.element(row("Rowan Day")).toBeVisible();
});

it("starts a person skipped as wrong unticked, and names each mailbox with replies to check once", async () => {
  const wait = { accountId: "fleet-mail", status: "review" as const, checkedAt: now, lastReadAt: now, pending: 1 };
  server.setView("field-notes", { skipped: { rowan: "Wrong person", noor: "Wrong time" }, hold: "Read this project's mailbox first",
    nativeMail: { clear: false, uncertain: 0, uncredited: 0, gmail: [{ ...wait, actionId: "mail-1" }, { ...wait, actionId: "mail-2" }] } });
  open("#/project/field-notes/email");
  await seen("Skipped: wrong person");
  await expect.element(page.getByRole("checkbox")).not.toBeChecked();
  await seen("A reply may be a request to stop. Check it first.");
  expect(page.getByText("has 2 replies to check", { exact: false }).elements()).toHaveLength(1);
});

it("says when a preview covers only the first fifty, and links a mailbox that cannot send to its account", async () => {
  const [ready] = fieldNotes().wave;
  if (!ready) throw new Error("The fixture has nobody ready");
  server.setView("field-notes", { wave: Array.from({ length: 51 }, (_, index) => ({ ...ready, contactId: "person-" + String(index), name: "Person " + String(index) })) });
  server.answers.set(project + "/preview", () => Response.json({ preview: "c".repeat(64), emails: [], held: [{ contactId: "rowan", reason: "Add a mailbox that can send, with its postal address" }] }));
  open("#/project/field-notes/email");
  await button("Preview the first 50 emails").click();
  await seen("Nobody can get an email now");
  await link("Add a mailbox that can send, with its postal address").click();
  await expect.element(row("Email desk@fieldnotes.example")).toBeVisible();
  expect(sent(project + "/preview")[0]?.contactIds).toHaveLength(50);
});

it("keeps the messages it could read, and says so when the rest did not load or a link is old", async () => {
  server.answers.set("/api/console/products/field-notes", () => Response.json({ error: "The comments could not be read." }, { status: 502 }));
  open("#/inbox");
  await expect.element(page.getByRole("alert").getByText("The comments could not be read.")).toBeVisible();
  await expect.element(page.getByRole("link", { name: /^Noor Ellis/u })).toBeVisible();
  await expect.element(page.getByRole("link", { name: /^Public comment/u })).not.toBeInTheDocument();
  server.answers.clear();
  await button("Refresh").click();
  await expect.element(page.getByRole("link", { name: /^Public comment/u })).toBeVisible();
  location.hash = "#/inbox/gone/approve";
  await seen("This project is not here");
  await link("Open the inbox").click();
  await expect.element(page.getByRole("link", { name: /^Noor Ellis/u })).toBeVisible();
});

it("puts a message that may have been sent first and never offers it as safe to send", async () => {
  open("#/inbox");
  const lost = row("Message from desk@fieldnotes.example");
  await expect.element(lost).toHaveFocus();
  await expect.element(lost.getByRole("note", { name: "May have been sent" }).getByText("Do not send it again.", { exact: false })).toBeVisible();
  expect(group("Inbox").getByRole("region").elements().map(node => node.getAttribute("aria-label"))).toEqual(["Check first", "Reply", "Approve", "Send by hand"]);
  for (const name of ["Approve", "Start sending by hand", "Copy text", "Skip", "Not sure"]) await expect.element(button(name)).not.toBeInTheDocument();
  await linked("I did not send it", inboxStory, "clickOutcome");
  await button("I did not send it").click();
  expect(sent(drafts)).toEqual([]);
  await box("Link, receipt or note").fill("Not in the sent folder");
  await button("I did not send it").click();
  await expect.element(row("Sam Reed")).toHaveFocus();
  await seen("Closed without sending: Message from desk@fieldnotes.example");
  await expect.element(group("Check first")).not.toBeInTheDocument();
  expect(sent(drafts)).toEqual([{ action: "report", actionId: "mail-lost", answer: "not-sent", evidence: "Not in the sent folder" }]);
});

it("clears several messages, decides once on a double click and leaves the held post in place", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await expect.element(row("Noor Ellis").getByText("Field Notes keeps inspection records", { exact: false })).toBeVisible();
  await linked("Approve", inboxStory, "approvalReady");
  await button("Approve").dblClick({ delay: 60 });
  await expect.element(row("Kit Marsh")).toBeVisible();
  await seen("Approved: Noor Ellis");
  await button("Skip").click();
  await expect.element(page.getByRole("group", { name: "Why skip it?" })).toHaveFocus();
  await button("Wrong person").click();
  await expect.element(row("Drew Lane")).toHaveFocus();
  await seen("Skipped: Kit Marsh");
  await expect.element(row("Drew Lane").getByText("No account is chosen yet.", { exact: false })).toBeVisible();
  await button("Approve").click();
  const held = row(post);
  await expect.element(held).toHaveFocus();
  await expect.element(held.getByText("Legal must check this first: pricing line.", { exact: false })).toBeVisible();
  await expect.element(button("Approve")).not.toBeInTheDocument();
  await held.getByText("Details", { exact: true }).click();
  await expect.element(held.getByText("Needs Legal Review: yes, pricing line", { exact: false })).toBeVisible();
  expect(sent(drafts).map(body => [body.action, body.actionId])).toEqual([["approve", "prospect-noor"], ["skip", "prospect-kit"], ["approve", "prospect-drew-2"]]);
  expect(sent(drafts)[0]).toMatchObject({ subject: "Field Notes for Lakeside Freight", body: expect.stringContaining("Hi Noor,") as string });
  expect(sent(drafts)[1]?.reason).toBe("Wrong person");
});

it("moves on at the click, and a slow save leaves typed words alone", async () => {
  open("#/inbox/field-notes/approve");
  const release = server.wait(drafts);
  await button("Approve").click();
  await expect.element(row("Kit Marsh")).toHaveFocus();
  await expect.element(page.getByRole("link", { name: /^Noor Ellis/u }).getByText("Saving")).toBeVisible();
  await button("Skip").click();
  await button("Other").click();
  await box("Reason").fill("Left the company in May");
  release();
  await seen("Approved: Noor Ellis");
  await expect.element(box("Reason")).toHaveValue("Left the company in May");
  refuseOnce(drafts, "This changed in another window.");
  await button("Skip").click();
  await expect.element(row("Drew Lane")).toHaveFocus();
  await link("Kit Marsh: This changed in another window.").click();
  await expect.element(row("Kit Marsh")).toBeVisible();
  await button("Skip").click();
  await button("Other").click();
  await expect.element(box("Reason")).toHaveValue("Left the company in May");
  await button("Skip").click();
  await seen("Skipped: Kit Marsh");
  expect(sent(drafts).map(body => body.action)).toEqual(["approve", "skip", "skip"]);
});

it("moves with j and k, does not act while someone types and opens the new draft after an edit", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await userEvent.keyboard("j");
  await expect.element(row("Kit Marsh")).toHaveFocus();
  await userEvent.keyboard("k");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await button("Edit").click();
  await box("Opening sentence").click();
  await userEvent.keyboard("just a kind sentence");
  await button("Save as a new draft").click();
  await seen("Ready to read again: Noor Ellis");
  await expect.element(row("Noor Ellis").getByText("just a kind sentence", { exact: false })).toBeVisible();
  expect(location.hash).toBe("#/inbox/field-notes/approve/prospect-noor-again");
  expect(sent(drafts)).toMatchObject([{ action: "edit", actionId: "prospect-noor", opener: "just a kind sentence" }]);
});

it("never puts another message in the place of one that is gone", async () => {
  open("#/inbox/field-notes/approve");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  const all = server.views["field-notes"]?.drafts ?? [];
  server.setView("field-notes", { drafts: all.filter(item => item.actionId !== "prospect-noor") });
  comeBack();
  await expect.element(page.getByText("This message is no longer waiting.")).toBeVisible();
  await expect.element(page.getByRole("article")).not.toBeInTheDocument();
  await expect.element(button("Approve")).not.toBeInTheDocument();
  location.hash = "#/inbox/field-notes/approve/prospect-kit";
  await expect.element(row("Kit Marsh")).toBeVisible();
  server.setView("field-notes", { drafts: all.map(item => item.actionId === "prospect-kit" ? { ...item, state: "sent" as const } : item) });
  comeBack();
  await expect.element(page.getByText("It was sent.", { exact: false })).toBeVisible();
  await link("Read it").click();
  await expect.element(row("Kit Marsh")).toBeVisible();
  await expect.element(button("Approve")).not.toBeInTheDocument();
  expect(sent(drafts)).toEqual([]);
});

it("puts a reply off until its day, brings it back and closes it when it is answered", async () => {
  open("#/inbox/field-notes/reply");
  const reply = row("Sam Reed");
  await expect.element(reply.getByText("Can you send the checklist before Friday?", { exact: false })).toBeVisible();
  await seen("Answer sam@hillworks.example from desk@fieldnotes.example.");
  await linked("Answered", inboxStory, "replyWaits");
  await button("Later").click();
  await expect.element(page.getByRole("group", { name: "When should it come back?" })).toHaveFocus();
  await button("In 3 days").click();
  await expect.element(row("Public comment")).toHaveFocus();
  await seen("Back on 13 Mar: Sam Reed");
  await expect.element(page.getByRole("link", { name: /^Sam Reed/u })).not.toBeInTheDocument();
  await expect.element(row("Public comment").getByText("Yes. Notes sync when you are back online.")).toBeVisible();
  await button("Approve reply").click();
  await seen("Reply approved.");
  expect(sent(comments + "/approve")).toEqual([{ draftFingerprint: "b".repeat(64), createAction: true, accountId: "fleet-x" }]);
  server.setView("field-notes", { asOf: now + 3 * 86_400_000 });
  comeBack();
  await page.getByRole("link", { name: /^Sam Reed/u }).click();
  await button("Answered").click();
  await seen("Answered: Sam Reed");
  await expect.element(group("Reply")).not.toBeInTheDocument();
  const [message] = server.views["field-notes"]?.messages ?? [];
  expect(sent(replies)).toEqual([{ action: "later", contactId: "sam", seenAt: message?.at, due: "2027-03-13" }, { action: "answered", contactId: "sam", seenAt: message?.at }]);
});

// spec/engine/index.md, "Story: Attribute replies and honor opt-outs"
it("lists a stop that nobody confirmed, and offers no approval without an account to answer from", async () => {
  const [reply] = server.views["field-notes"]?.messages ?? [];
  if (!reply) throw new Error("The fixture has no reply");
  server.setView("field-notes", { messages: [reply, { ...reply, id: "thread-drew", actionId: null, contactId: "drew", type: "stop", text: "Please stop.", answered: true, at: now - 9_000_000 }] });
  server.desks["field-notes"] = { ...desk("field-notes"), accounts: [] };
  open("#/inbox/field-notes/reply");
  await expect.element(group("Reply").getByRole("link", { name: /^Drew Lane.*Asked to stop/u })).toBeVisible();
  await expect.element(row("Drew Lane").getByText("Please stop.")).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Drew Lane asked to stop" })).toBeVisible();
  await expect.element(button("Copy address")).not.toBeInTheDocument();
  await expect.element(button("Answered")).not.toBeInTheDocument();
  await button("They asked to stop").click();
  await inDialog("Stop writing to this person?", "Stop writing").click();
  await seen("Nobody will write to Drew Lane again.");
  await expect.element(group("Reply").getByRole("link", { name: /^Drew Lane/u })).not.toBeInTheDocument();
  await page.getByRole("link", { name: /^Public comment/u }).click();
  await expect.element(button("Approve reply")).not.toBeInTheDocument();
  await expect.element(link("No X account can answer yet. Your agent can add one.")).toHaveAttribute("href", "#/setup/field-notes/agent");
});

// spec/engine/index.md, "Story: Attribute replies and honor opt-outs"
it("sends a confirmed stop at once while another save runs, and says so when the stop itself is refused", async () => {
  open("#/inbox/field-notes/approve");
  const release = server.wait(drafts);
  await button("Approve").click();
  await page.getByRole("link", { name: /^Sam Reed/u }).click();
  await button("They asked to stop").click();
  const question = page.getByRole("dialog", { name: "Stop writing to this person?", exact: false });
  await expect.element(question.getByRole("button", { name: "Cancel" })).toHaveFocus();
  refuseOnce(replies, "The ledger is busy. Try again.");
  await question.getByRole("button", { name: "Stop writing" }).click();
  const refused = "Not on the stop list yet. Sam Reed: The ledger is busy. Try again.";
  await expect.element(link(refused)).toBeVisible();
  await expect.element(question.getByRole("alert")).toHaveTextContent(refused);
  await expect.element(question.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect.element(row("Sam Reed")).toBeVisible();
  const answer = server.wait(replies);
  await question.getByRole("button", { name: "Stop writing" }).click();
  await expect.element(question.getByRole("button", { name: "Saving" })).toBeVisible();
  await expect.element(question.getByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(question).toBeVisible();
  answer();
  await seen("Nobody will write to Sam Reed again.");
  await expect.element(page.getByRole("link", { name: /^Noor Ellis/u }).getByText("Saving")).toBeVisible();
  release();
  await seen("Approved: Noor Ellis");
  await expect.element(page.getByRole("link", { name: /^Sam Reed/u })).not.toBeInTheDocument();
  expect(sent(drafts).map(body => body.action)).toEqual(["approve"]);
  expect(sent(replies)).toEqual([{ action: "stop", contactId: "sam" }, { action: "stop", contactId: "sam" }]);
});

it("asks once before a stop, takes it without a name, and takes a name inside the message", async () => {
  server.setList({ operator: null });
  open("#/inbox/field-notes/reply");
  await linked("They asked to stop", 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"', "suppress");
  await button("They asked to stop").click();
  await inDialog("Stop writing to this person?", "Cancel").click();
  expect(sent(replies)).toEqual([]);
  await button("They asked to stop").click();
  await inDialog("Stop writing to this person?", "Stop writing").click();
  await seen("Nobody will write to Sam Reed again.");
  expect(sent(replies)).toEqual([{ action: "stop", contactId: "sam" }]);
  await expect.element(row("Public comment").getByText("The text is not kept here. Open the thread to read it.")).toBeVisible();
  await expect.element(button("Approve reply")).not.toBeInTheDocument();
  refuseOnce(comments + "/dismiss", "The ledger is busy. Try again.");
  await button("They asked to stop").click();
  await inDialog("Stop writing to this person?", "Stop writing").click();
  await expect.element(page.getByRole("dialog").getByText("Not on the stop list yet. Public comment: The ledger is busy. Try again.")).toBeVisible();
  await inDialog("Stop writing to this person?", "Stop writing").click();
  await seen("This person will not be contacted again.");
  const stop = { draftFingerprint: "b".repeat(64), suppressAuthor: true, reason: "Asked to stop" };
  expect(sent(comments + "/dismiss")).toEqual([stop, stop]);
  await page.getByRole("link", { name: /^Noor Ellis/u }).click();
  await expect.element(button("Approve")).not.toBeInTheDocument();
  await box("Your name, kept with every decision").fill("maya");
  await userEvent.keyboard("{Enter}");
  await seen("Reviewing as maya.");
  await expect.element(row("Noor Ellis")).toHaveFocus();
  await expect.element(button("Approve")).toBeVisible();
});

// spec/app/index.md, "A person reports what happened on the site"
it("records a past send while the project is paused, and never because of the Enter key", async () => {
  open("#/inbox/field-notes/click/mail-ready");
  await expect.element(button("I sent it")).toBeVisible();
  const [first, second] = projects().projects;
  if (!first || !second) throw new Error("The fixture has no projects");
  server.setList({ projects: [{ ...first, paused: true }, second] });
  comeBack();
  await seen("Field Notes is paused.");
  await box("Link, receipt or note").fill("Did not go, the mailbox refused it");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("group", { name: "Choose what happened" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(sent(drafts)).toEqual([]);
  await box("Link, receipt or note").fill("https://mail.fieldnotes.example/sent/2");
  await button("I sent it").click();
  await seen("Marked as sent: Drew Lane");
  expect(sent(drafts)).toEqual([{ action: "report", actionId: "mail-ready", answer: "sent", evidence: "https://mail.fieldnotes.example/sent/2" }]);
  location.hash = "#/inbox/field-notes/sent/mail-ready";
  await row("Drew Lane").getByText("Details", { exact: true }).click();
  await expect.element(link("https://mail.fieldnotes.example/sent/2")).toBeVisible();
  await expect.element(page.getByRole("link", { name: /^Drew Lane 10 Mar/u })).toBeVisible();
});

it("records each of the three outcomes of sending by hand", async () => {
  open("#/inbox/field-notes/click/mail-ready");
  await box("Link, receipt or note").fill("The page did not open");
  await button("I did not send it").click();
  await seen("Closed without sending: Drew Lane");
  location.hash = "#/inbox/field-notes/approve/prospect-noor";
  await button("Approve").click();
  await seen("Approved: Noor Ellis");
  location.hash = "#/inbox/field-notes/click/prospect-noor";
  await expect.element(button("Start sending by hand")).not.toBeInTheDocument();
  await link("Finish “Message from desk@fieldnotes.example” first.").click();
  await box("Link, receipt or note").fill("Not in the sent folder");
  await button("I did not send it").click();
  await seen("Closed without sending: Message from desk@fieldnotes.example");
  location.hash = "#/inbox/field-notes/click/prospect-noor";
  await linked("Start sending by hand", releaseStory, "reserve");
  await expect.element(button("Copy text")).not.toBeInTheDocument();
  await button("Start sending by hand").click();
  await expect.element(page.getByRole("group", { name: "What happened" })).toHaveFocus();
  await expect.element(button("Copy text")).toBeVisible();
  await button("Not sure").click();
  await expect.element(page.getByText("Do not send it again.", { exact: false })).toBeVisible();
  await expect.element(group("Check first").getByRole("link", { name: /^Noor Ellis/u })).toBeVisible();
  await expect.element(button("Copy text")).not.toBeInTheDocument();
  await expect.element(button("Not sure")).not.toBeInTheDocument();
  await box("Link, receipt or note").fill("https://mail.fieldnotes.example/sent/1");
  await button("I sent it").click();
  await seen("Marked as sent: Noor Ellis");
  expect(sent(drafts).filter(body => body.action === "report")).toEqual([
    { action: "report", actionId: "mail-ready", answer: "not-sent", evidence: "The page did not open" },
    { action: "report", actionId: "mail-lost", answer: "not-sent", evidence: "Not in the sent folder" },
    { action: "report", actionId: "prospect-noor", answer: "not-sure", evidence: "Not sure" },
    { action: "report", actionId: "prospect-noor", answer: "sent", evidence: "https://mail.fieldnotes.example/sent/1" },
  ]);
  await link("Sent").click();
  await expect.element(page.getByRole("list").getByRole("link", { name: /^Noor Ellis/u })).toBeVisible();
});

// spec/app/index.md, "Story: Set up projects, accounts and domains"
it("adds a project and an account, and checks only the project's own domain on request", async () => {
  open("#/setup");
  await expect.element(page.getByText("No service is connected.")).toBeVisible();
  await button("Add a project").click();
  for (const [label, value] of [["Name", "Tide Tables"], ["Website", "https://tidetables.example"], ["Offer", "Tide charts for small ports"], ["Who it is for", "Harbor masters"], ["Goal", "5 pilots by June"], ["Places", "Lisbon, Porto"]] as const) {
    await page.getByRole("form", { name: "Add a project" }).getByRole("textbox", { name: label, exact: true }).fill(value);
  }
  await button("Add project").click();
  await expect.element(page.getByRole("heading", { name: "Tide Tables" })).toBeVisible();
  expect(sent("/api/pipeline")).toEqual([{ name: "Tide Tables", url: "https://tidetables.example", offer: "Tide charts for small ports", audience: "Harbor masters", goal: "5 pilots by June", markets: ["Lisbon", "Porto"] }]);
  await button("Add an account").click();
  await page.getByRole("combobox", { name: "Channel" }).selectOptions("linkedin");
  await box("Address or handle").fill("fieldnotes-demo");
  await button("Save account").click();
  await expect.element(row("LinkedIn fieldnotes-demo").getByText("LinkedIn is signed out")).toBeVisible();
  expect(sent("/api/pipeline/tide-tables/accounts")).toEqual([{ channel: "linkedin", sender: "fieldnotes-demo", profile: null, owner: "maya", vaultItem: null, login: "needs-login" }]);
  await button("Add an account").click();
  await box("Address or handle").fill("zoe@tidetables.example");
  await button("Save account").click();
  const mailbox = row("Email zoe@tidetables.example");
  await mailbox.getByRole("button", { name: "I signed in" }).click();
  await expect.element(mailbox.getByText("Cannot send yet")).toBeVisible();
  await expect.element(mailbox.getByText("Signed in", { exact: true })).not.toBeInTheDocument();
  await show("Email zoe@tidetables.example");
  await mailbox.getByRole("button", { name: "Edit" }).click();
  await box("Postal address for emails").fill("2 Demo Plaza");
  await button("Save account").click();
  await expect.element(mailbox.getByText("Signed in", { exact: true })).toBeVisible();
  location.hash = "#/setup/field-notes";
  await expect.element(row("Email desk@fieldnotes.example").getByText("Signed in")).toBeVisible();
  await show("Email desk@fieldnotes.example");
  await row("Email desk@fieldnotes.example").getByRole("button", { name: "Edit" }).click();
  await expect.element(box("Address or handle")).toHaveAttribute("readonly");
  await expect.element(box("Channel")).toHaveAttribute("readonly");
  await expect.element(box("Postal address for emails")).toBeRequired();
  await button("Cancel").click();
  const domains = group("Domains");
  await expect.element(domains.getByText("A free mailbox. Its provider manages the records.")).toBeVisible();
  expect(domains.getByRole("button").elements()).toHaveLength(1);
  await domains.getByRole("button", { name: "Check now" }).click();
  await domains.getByRole("button", { name: "Show records" }).click();
  await expect.element(page.getByRole("complementary", { name: "Records for fieldnotes.example" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(domains.getByRole("button", { name: "Show records" })).toHaveFocus();
  await page.getByText("Connect an agent").click();
  await expect.element(page.getByText("pnpm gtm mcp --project field-notes")).toBeVisible();
});

// spec/engine/index.md, "Story: Publish social posts"
it("lists posts with their state, shows loose media, and says what early users did", async () => {
  open("#/project/field-notes/posts");
  const waiting = group("Waiting").getByRole("link", { name: post, exact: false });
  await expect.element(waiting.getByText("Legal must check")).toBeVisible();
  await expect.element(waiting).toHaveAttribute("data-quint", "publishable");
  await expect.element(row("Walkaround cut").getByText("The file is not on this computer.")).toBeVisible();
  await expect.element(page.getByText("Still to check: quality")).toBeVisible();
  await expect.element(row("Van card").getByRole("img", { name: "Van card" })).toBeInTheDocument();
  await expect.element(row("Van card").getByText("The file is not on this computer.")).not.toBeInTheDocument();
  await waiting.click();
  await expect.element(row(post).getByRole("heading", { name: "Post on X" })).toBeVisible();
  location.hash = "#/project/field-notes/results";
  await expect.element(page.getByText("It is too early to change the pitch.", { exact: false })).toBeVisible();
  expect(group("Results").getByRole("listitem").elements().map(node => node.textContent)).toEqual(["Emailed2", "Replied1", "Meetings0"]);
  await expect.element(page.getByText("1 joined. 1 left within 60 seconds.")).toBeVisible();
});

// spec/engine/index.md, "Keep paid discovery and social review separate from delivery"
it("suggests a social step only for a person with a profile on that channel", async () => {
  open("#/project/field-notes/warm-up");
  await button("Suggest a step").click();
  await seen("Nobody here has an X profile yet.");
  await box("Reason").fill("They posted about depots");
  await button("Save suggestion").click();
  await expect.element(page.getByRole("alert").getByText("Nobody here has an X profile yet.")).toBeVisible();
  await button("Cancel").click();
  await button("Discard").click();
  server.setView("field-notes", { people: fieldNotes().people.map(one => one.contactId === "noor" ? { ...one, routes: ["email", "x"] } : one) });
  comeBack();
  await button("Suggest a step").click();
  await expect.element(page.getByRole("combobox", { name: "Person" })).toBeVisible();
  expect(page.getByRole("combobox", { name: "Person" }).getByRole("option").elements().map(node => node.textContent)).toEqual(["Choose", "Noor Ellis, Lakeside Freight"]);
});

const screens = ["#/", "#/project/field-notes/segments", "#/project/field-notes/companies", "#/project/field-notes/people", "#/project/field-notes/warm-up",
  "#/project/field-notes/email", "#/project/field-notes/results", "#/project/field-notes/posts", "#/inbox", "#/inbox/field-notes/approve/prospect-noor", "#/setup", "#/setup/field-notes"];
const scrolls = (node: Element) => {
  for (let at = node.parentElement; at && at.tagName !== "MAIN"; at = at.parentElement) if (getComputedStyle(at).overflowX === "auto") return true;
  return false;
};
it("fits a phone on every screen, also a small one with large text, and keeps every target large enough", async () => {
  for (const [width, height, text] of [[390, 844, ""], [320, 640, "200%"]] as const) {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = text;
    open();
    await expect.element(page.getByRole("heading", { name: "Today" })).toBeVisible();
    for (const hash of screens) {
      location.hash = hash;
      await expect.element(page.getByRole("main").getByRole("heading").first()).toBeVisible();
      const wide = [...document.querySelectorAll("header *, main *")].filter(node => !node.closest(".sr-only") && !scrolls(node) && node.getBoundingClientRect().right > width + 1);
      expect({ hash, width: document.documentElement.scrollWidth, wide: wide.map(node => node.outerHTML.slice(0, 80)) }).toEqual({ hash, width, wide: [] });
      const small = page.getByRole("button").elements().filter(node => node.tagName === "BUTTON" && node.getBoundingClientRect().height > 0 && node.getBoundingClientRect().height < 36);
      expect(small.map(node => node.textContent)).toEqual([]);
    }
  }
});

it("says what was saved without covering a word or a control, and without moving the page", async () => {
  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768], [390, 844]] as const) {
    await page.viewport(width, height);
    server = consoleFetch();
    vi.stubGlobal("fetch", server.fetch);
    open("#/inbox/field-notes/approve/prospect-noor");
    await expect.element(row("Noor Ellis")).toBeVisible();
    const top = document.querySelector("main")?.getBoundingClientRect().top;
    await button("Approve").click();
    await expect.element(row("Kit Marsh")).toBeVisible();
    const notice = page.getByText("Approved: Noor Ellis", { exact: true });
    await expect.element(notice).toBeInViewport();
    expect(document.querySelector("main")?.getBoundingClientRect().top).toBe(top);
    const box = notice.element().getBoundingClientRect();
    const over = [...document.querySelectorAll("a, button, h1, h2, h3, p, span, main")].filter(node => {
      const { left, right, top: from, bottom, width: wide, height: tall } = node.getBoundingClientRect();
      return wide > 1 && tall > 1 && !node.contains(notice.element()) && !notice.element().contains(node) && left < box.right && right > box.left && from < box.bottom && bottom > box.top;
    });
    expect({ width, over: over.map(node => node.outerHTML.slice(0, 80)) }).toEqual({ width, over: [] });
  }
});

it("goes from the phone list to one message and back", async () => {
  await page.viewport(390, 844);
  open("#/inbox/field-notes/approve");
  await expect.element(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await expect.element(row("Noor Ellis")).not.toBeInTheDocument();
  await page.getByRole("link", { name: /^Noor Ellis/u }).click();
  await expect.element(row("Noor Ellis")).toBeVisible();
  await expect.element(button("Approve")).toBeInViewport();
  await link("Back").click();
  await expect.element(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
});
