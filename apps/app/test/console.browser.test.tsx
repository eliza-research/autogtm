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
  await expect.element(page.getByText("Practice ledger")).toBeVisible();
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
  open("#/inbox/field-notes/reply");
  const reply = row("Sam Reed");
  await expect.element(reply.getByText("Can you send the checklist before Friday?", { exact: false })).toBeVisible();
  await expect.element(reply.getByText("desk@fieldnotes.example", { exact: true })).toBeVisible();
  await linked("Mark answered", 'spec/app/index.md, "Story: Approve messages and answer replies"', "replyWaits");
  await button("Mark answered").click();
  await page.getByLabelText("Next step").fill("Send the checklist");
  await userEvent.keyboard("{Enter}");
  await expect.element(row("Public comment")).toHaveFocus();
  expect(sent(project)).toMatchObject([{ op: "followup", contactId: "sam", owner: "maya", next: "Send the checklist", status: "open" }]);
  await expect.element(row("Public comment").getByText("Yes. Notes sync when you are back online.")).toBeVisible();
});

it("records each of the three outcomes of sending by hand", async () => {
  open("#/inbox/field-notes/click");
  await link("Drew Lane email Field Notes for West Bay").click();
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
  await expect.element(page.getByText("linkedin · fleet-linked")).toBeVisible();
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

const screens = ["#/", "#/project/field-notes/segments", "#/project/field-notes/companies", "#/project/field-notes/people", "#/project/field-notes/warm-up",
  "#/project/field-notes/email", "#/project/field-notes/results", "#/project/field-notes/posts", "#/inbox/field-notes/approve/prospect-noor", "#/setup/field-notes"];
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
  root.render(<ProjectLibrary projects={shelves} />);
  for (const item of shelves) {
    const link = page.getByRole("link", { name: item.name, exact: true });
    await expect.element(link).toHaveAttribute("href", "?library=" + item.product);
    await expect.element(link).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(link).toHaveAttribute("data-quint", "open");
    root.render(<ProjectLibrary projects={shelves} selected={item} initial={{
      product: item.product, total: 1, items: [{
        id: 1, section: "Research", source: "Notebook", title: item.product + " report", path: "intro.txt",
        format: "text", digest: "a".repeat(64), bytes: 42,
      }],
    }} />);
    await expect.element(page.getByRole("heading", { level: 1, name: item.name })).toBeVisible();
    await expect.element(page.getByRole("button", { name: new RegExp(item.product + " report", "u") })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Next" })).toBeDisabled();
    await expect.element(page.getByRole("link", { name: "All projects" })).toHaveAttribute("data-quint", "home");
    await expect.element(page.getByRole("link", { name: "Open console" })).toHaveAttribute("href", "./#/project/" + item.product + "/segments");
    expect(container.textContent).not.toContain(item === shelves[0] ? "press report" : "studio report");
  }
});
