// spec/engine/index.md, "Story: Keep a board of go-to-market work"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase, handleMcpRequest, openDatabase, runCli } from "../src/index.ts";

interface Card {
  key: string;
  title: string;
  status: string;
  result: string | null;
  signed_off_by: string | null;
  needs_sign_off: number;
}

function start() {
  const db = createInMemoryDatabase();
  const engine = createEngine(db);
  const board = async (op: string, args: Record<string, unknown> = {}) => engine.execute("gtm_setup", { op: `board.${op}`, ...args });
  const cards = async (column: string) => ((await board("show")).data?.["columns"] as Record<string, Card[]>)[column] ?? [];
  return { db, engine, board, cards };
}

describe("Story: Keep a board of go-to-market work", () => {
  it("puts the groundwork on the board of a new project once, and on an older project when asked", async () => {
    const { db, engine, board, cards } = start();
    try {
      const created = await engine.execute("gtm_setup", { op: "init", name: "Demo Co" });
      expect(created.data?.["board"]).toMatchObject({ todo: 28, doing: 0, done: 0, skipped: 0, next: "Say who the customer is (customer)" });
      const keys = (await cards("todo")).map((card) => card.key);
      expect(keys).toEqual(expect.arrayContaining(["customer", "positioning", "competitors", "keywords", "demand-signals", "stats", "thesis", "website-search", "website-ai-search", "website-signoff", "offer-price", "messaging-kit", "social-proof", "goals-budget", "lead-capture", "link-labels", "profiles", "posting-routine", "email-list", "first-links", "launch-plan", "email-footer", "sales-kit", "after-yes"]));
      expect((await cards("todo")).filter((card) => card.needs_sign_off === 1).map((card) => card.key)).toEqual(["offer-price", "thesis", "goals-budget", "website-signoff", "launch-plan", "first-segment"]);

      await board("move", { card: "customer", to: "doing" });
      await engine.execute("gtm_setup", { op: "init", name: "Demo Co" });
      expect((await board("seed")).data?.["added"]).toEqual([]);
      expect(await cards("todo")).toHaveLength(27);
      expect((await cards("doing")).map((card) => card.key)).toEqual(["customer"]);

      db.prepare("DELETE FROM board_cards WHERE key IN ('keywords', 'thesis')").run();
      expect((await board("show")).data?.["text"]).not.toContain("No cards yet");
      expect((await board("seed")).data?.["added"]).toEqual(["keywords", "thesis"]);
      expect((await cards("doing")).map((card) => card.key)).toEqual(["customer"]);

      db.prepare("INSERT INTO workspaces (id, slug, name, created_at, updated_at) VALUES ('old', 'older', 'Older', 1, 1)").run();
      expect((await board("show", { workspace_id: "older" })).data?.["text"]).toContain("No cards yet. gtm board seed");
      expect((await board("seed", { workspace_id: "older" })).data?.["added"]).toHaveLength(28);

      const today = await engine.execute("gtm_setup", { op: "today", workspace_id: "demo-co" });
      expect(today.data?.["board"]).toMatchObject({ todo: 27, doing: 1 });
      expect(today.data?.["nextAction"]).toContain("Say who the customer is (customer)");
    } finally {
      engine.close();
    }
  });

  it("finishes a card only with a result, skips one only with a reason, and refuses another column", async () => {
    const { engine, board, cards } = start();
    try {
      await engine.execute("gtm_setup", { op: "init", name: "Demo Co" });
      const bare = await board("move", { card: "keywords", to: "done" });
      expect(bare.ok).toBe(false);
      expect(bare.error).toContain("needs a result");
      expect((await board("move", { card: "keywords", to: "skipped" })).error).toContain("reason");
      expect((await board("move", { card: "keywords", to: "blocked" })).ok).toBe(false);
      expect((await board("move", { card: "no-such-card", to: "doing" })).error).toContain("website-signoff");
      expect((await cards("todo")).map((card) => card.key)).toContain("keywords");

      const done = await board("move", { card: "keywords", to: "done", result: "42 terms in keywords.csv, 5 chosen" });
      expect(done.ok).toBe(true);
      expect(await cards("done")).toMatchObject([{ key: "keywords", result: "42 terms in keywords.csv, 5 chosen" }]);
      await board("move", { card: "interviews", to: "skipped", reason: "No customers yet" });
      expect(await cards("skipped")).toMatchObject([{ key: "interviews", result: "No customers yet" }]);

      const added = await board("add", { title: "Book the launch date", area: "Launch" });
      expect(added.data?.["card"]).toMatchObject({ key: "book-the-launch-date", status: "todo" });
      expect((await board("add", { title: "Book the launch date" })).ok).toBe(false);
      expect((await board("add", {})).ok).toBe(false);
    } finally {
      engine.close();
    }
  });

  it("takes the sign-off of the website only with the name of the person who said yes", async () => {
    const { engine, board, cards } = start();
    try {
      await engine.execute("gtm_setup", { op: "init", name: "Demo Co" });
      const unsigned = await board("move", { card: "website-signoff", to: "done", result: "Homepage checked" });
      expect(unsigned.ok).toBe(false);
      expect(unsigned.error).toContain("signed_off_by");
      expect(await cards("done")).toEqual([]);

      await board("move", { card: "website-signoff", to: "done", result: "Homepage checked", signed_off_by: "Ada" });
      expect(await cards("done")).toMatchObject([{ key: "website-signoff", signed_off_by: "Ada" }]);

      await board("move", { card: "website-signoff", to: "todo" });
      expect((await cards("todo")).find((card) => card.key === "website-signoff")).toMatchObject({ signed_off_by: null, result: "Homepage checked" });
      expect((await board("move", { card: "website-signoff", to: "done" })).ok).toBe(false);
    } finally {
      engine.close();
    }
  });

  it("shows the same board to an agent over MCP, in the terminal and on the page", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-board-"));
    const db = join(dir, "gtm.sqlite");
    const lines: string[] = [];
    const opened: string[] = [];
    const io = { stdout: (chunk: string) => lines.push(chunk), stderr: (chunk: string) => lines.push(chunk), openPage: (url: string) => opened.push(url) };
    try {
      expect((await runCli(["setup", "init", "--name", "Ada & <Co>", "--slug", "ada", "--db", db], io)).exitCode).toBe(0);
      await runCli(["board", "move", "customer", "--to", "done", "--result", "Segment smb-ops <saved>", "--db", db], io);

      const shown = await runCli(["board", "--db", db], io);
      expect(shown.output).toContain("To do (27)");
      expect(shown.output).toContain("Done (1)");
      expect(shown.output).toContain("✓ Say who the customer is");
      expect(shown.output).toContain("✍ Sign off the website");
      const asJson = JSON.parse((await runCli(["board", "show", "--json", "--db", db], io)).output) as { data: { summary: { done: number } } };
      expect(asJson.data.summary.done).toBe(1);
      expect((await runCli(["board", "move", "thesis", "--to", "done", "--result", "x", "--db", db], io)).exitCode).toBe(1);

      const page = await runCli(["board", "open", "--db", db], io);
      expect(page.exitCode).toBe(0);
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatch(/^file:\/\/.*\/boards\/ada\.html$/);
      const html = readFileSync(join(dir, "boards", "ada.html"), "utf8");
      expect(html).toContain(`data-story='spec/engine/index.md, "Story: Keep a board of go-to-market work"'`);
      expect(html).toContain("<h1>Ada &amp; &lt;Co&gt;</h1>");
      expect(html).toContain("Segment smb-ops &lt;saved&gt;");
      expect(html).not.toContain("<saved>");
      expect(html.indexOf('data-column="done"')).toBeLessThan(html.indexOf('data-card="customer"'));
      expect(html.indexOf('data-card="website-signoff"')).toBeLessThan(html.indexOf('data-column="doing"'));

      const engine = createEngine(openDatabase(db));
      try {
        const call = await handleMcpRequest(engine, { id: 1, method: "tools/call", params: { name: "gtm_setup", arguments: { op: "board.show" } } });
        const [content] = call?.result?.["content"] as [{ text: string }];
        const answer = JSON.parse(content.text) as { ok: boolean; data: { text: string; columns: Record<string, Card[]> } };
        expect(answer.ok).toBe(true);
        expect(answer.data.columns["done"]?.map((card) => card.key)).toEqual(["customer"]);
        expect(answer.data.text).toContain("To do (27)");
      } finally {
        engine.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
