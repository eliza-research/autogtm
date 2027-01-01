// spec/engine/index.md, "Story: Configure composable project modules"
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_DEFINITIONS } from "../src/index.ts";

const SKILLS = join(import.meta.dirname, "../../../.agents/skills");
const guides = readdirSync(SKILLS)
  .filter((name) => /^\d\d-/.test(name))
  .map((name) => readFileSync(join(SKILLS, name, "SKILL.md"), "utf8"));
const findAll = (pattern: RegExp) => guides.flatMap((guide) => [...guide.matchAll(pattern)].map((match) => match.slice(1)));

describe("what the skills tell an agent to do", () => {
  it("shows one tool call per skill, with an op and inputs its tool knows", () => {
    const calls = findAll(/`(gtm_\w+)` `(\{"op": .+?\})`/g);
    const wrong = calls.flatMap(([name = "", call = ""]) => {
      const inputs = TOOL_DEFINITIONS.find((tool) => tool.name === name)?.inputSchema.properties as Record<string, { enum?: string[] }> | undefined;
      const { op, ...given } = JSON.parse(call) as Record<string, unknown>;
      const isKnown = inputs?.["op"]?.enum?.includes(String(op)) && Object.keys(given).every((key) => Object.hasOwn(inputs, key));
      return isKnown ? [] : [call];
    });
    expect(new Set(calls.map(([name]) => name)).size).toBe(11);
    expect(wrong).toEqual([]);
  });

  it("shows texts a customer can read as they are saved", () => {
    const texts = findAll(/--(?:body|body-md|first-reply-md|subject) (\$'[^']*'|"[^"]*")/g).map(([text = ""]) => text);
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.filter((text) => /\b(?:[SDL]|FAQ)\d+\b/.test(text) || (text.startsWith('"') && text.includes("\\n")))).toEqual([]);
  });

  it("says where every example address comes from", () => {
    const addresses = findAll(/(\{[^{}]*"email":[^{}]*\})/g).map(([item = ""]) => item);
    expect(addresses.length).toBeGreaterThan(2);
    expect(addresses.filter((item) => !/"email_status": ?"(?:published|vendor_verified)"/.test(item))).toEqual([]);
  });
});
