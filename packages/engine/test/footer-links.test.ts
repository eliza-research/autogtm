import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

const ADDRESS = "Acme Inc., 12 Main St, Springfield, IL 62701";
const FOOTER = "Acme Inc, 12 Main St\nSpringfield, IL 62701\nReply STOP to opt out.";

describe("What a text needs before it goes out", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou({ modules: ["content", "seo"] });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    homou.addContact({ id: "c-bob", firstName: "Bob", email: "bob@fine.example" });
  });
  afterEach(() => {
    homou.close();
  });

  const stageDraft = async (args: Row) => homou.run("gtm_outreach", { op: "draft.stage", subject: "Hi", body: "hello", ...args });
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };
  const readDraft = async (id: unknown) => ((await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"] as Row[]).find((saved) => saved["id"] === id);

  // spec/engine/index.md, "Story: Enforce outreach safety / A cold email carries the sender's postal address and a way out"
  it("drafts a cold email only with the saved postal address and a way out, and takes back one that waits without them", async () => {
    const early = await stageDraft({ contact_id: "c-ann" });
    expect(early["footer"]).toContain("footer.set");
    const waiting = (early["draft"] as Row)["id"];
    await homou.run("gtm_outreach", { op: "draft.stage_homou", id: waiting });
    expect(await readDraft(waiting)).toMatchObject({ status: "staged" });

    expect(await refusal("gtm_setup", { op: "footer.set" })).toContain("postal_address");
    expect((await homou.run("gtm_setup", { op: "footer.set", postal_address: ADDRESS }))["postal_address"]).toBe(ADDRESS);

    const [warning] = (await homou.run("gtm_setup", { op: "today" }))["warnings"] as string[];
    expect(warning).toContain("lacks the postal address");
    expect(await readDraft(waiting)).toMatchObject({ status: "paused_gate", homou_approval_id: null });

    const bare = await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-bob", body: "hello" });
    expect(bare).toContain(`lacks the postal address (${ADDRESS}) and a line that says how to opt out`);
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-bob", body: "hello\n\nReply STOP to opt out." })).toContain(`lacks the postal address (${ADDRESS})`);
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-bob", body: `hello\n\n${ADDRESS}` })).toContain("lacks a line that says how to opt out");

    const whole = await stageDraft({ contact_id: "c-bob", body: `hello\n\n${FOOTER}` });
    expect(whole["footer"]).toBeUndefined();
    const id = (whole["draft"] as Row)["id"];
    const approval = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id }))["homouApprovalId"];
    homou.sayYes(approval);
    expect(homou.sent).toMatchObject([{ to: "bob@fine.example" }]);
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / A cold email carries the sender's postal address and a way out"
  it("asks no footer of an answer to somebody who wrote, nor of a message on another site", async () => {
    await homou.run("gtm_setup", { op: "footer.set", postal_address: ADDRESS });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text: "Tell me more" });
    const answer = await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:ann@acme.example", body: "Sure, here it is" });
    expect(answer["draft"]).toMatchObject({ body: "Sure, here it is" });
    const card = await stageDraft({ contact_id: "c-bob", channel: "linkedin", recipient_handle: "https://www.linkedin.com/in/bob", body: "hello" });
    expect(card["draft"]).toMatchObject({ channel: "linkedin" });
    expect(card["footer"]).toBeUndefined();
  });

  // spec/engine/index.md, "Story: Tell where a visitor came from"
  it("lists the links to the own website that do not say where they were placed, and changes no text", async () => {
    const link = "https://acme.example/pricing";
    expect((await stageDraft({ contact_id: "c-bob", body: `see ${link}` }))["unlabelledLinks"]).toBeUndefined();

    await homou.run("gtm_seo", { op: "site.set", site_url: "https://www.acme.example" });
    await homou.run("gtm_setup", { op: "pipeline.upsert", slug: "capital" });
    const mail = await stageDraft({ contact_id: "c-bob", pipeline_slug: "capital", body: `see ${link}. Also https://other.example/x and https://docs.acme.example/a?utm_source=email` });
    expect(mail["unlabelledLinks"]).toEqual([
      { link, missing: ["utm_source", "utm_medium", "utm_campaign"], suggested: `${link}?utm_source=email&utm_medium=email&utm_campaign=capital` },
      {
        link: "https://docs.acme.example/a?utm_source=email",
        missing: ["utm_medium", "utm_campaign"],
        suggested: "https://docs.acme.example/a?utm_source=email&utm_medium=email&utm_campaign=capital",
      },
    ]);
    expect(mail["draft"]).toMatchObject({ body: `see ${link}. Also https://other.example/x and https://docs.acme.example/a?utm_source=email` });

    const labelled = `${link}?utm_source=email&utm_medium=email&utm_campaign=capital`;
    expect((await stageDraft({ contact_id: "c-ann", body: `see ${labelled}` }))["unlabelledLinks"]).toBeUndefined();

    const post = await homou.run("gtm_content", { op: "upsert", platform: "linkedin", body_md: "What we learned", first_reply_md: `Details: ${link}` });
    expect(post["unlabelledLinks"]).toEqual([{ link, missing: ["utm_source", "utm_medium", "utm_campaign"], suggested: `${link}?utm_source=linkedin&utm_medium=social&utm_campaign=default` }]);
    expect(post["item"]).toMatchObject({ first_reply_md: `Details: ${link}` });
    const clean = await homou.run("gtm_content", { op: "upsert", platform: "x", body_md: "No link here", first_reply_md: `${link}?utm_source=x&utm_medium=social&utm_campaign=default` });
    expect(clean["unlabelledLinks"]).toBeUndefined();
  });
});
