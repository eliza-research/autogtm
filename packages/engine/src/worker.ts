// spec/engine/index.md, "Story: Coordinate parallel agents"
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { queue } from "./agents.ts";
import type { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { id } from "./records.ts";

const config = S.Struct({
  agent: S.Literals(["codex","claude"]),
  taskId: S.optionalKey(id),
  audienceId: S.optionalKey(id),
  model: S.optionalKey(id),
  parallel: S.optionalKey(S.Int.check(S.isBetween({ minimum:1, maximum:4 }))),
  turns: S.optionalKey(S.Int.check(S.isBetween({ minimum:1, maximum:100 }))),
  shareBriefAndEvidence: S.Literal(true),
});

async function infer(agent: "codex" | "claude", prompt: string, model?: string): Promise<unknown> {
  const cwd = await mkdtemp(join(tmpdir(), "autogtm-agent-"));
  try {
    const { HOME, PATH, USER, LOGNAME, SHELL, TMPDIR, CODEX_HOME, CLAUDE_CONFIG_DIR } = process.env;
    const output = join(cwd, "result.json");
    const codex = agent === "codex";
    const override = model ? ["--model",model] : [];
    const args = codex
      ? ["exec",...override,"--ephemeral","--sandbox","read-only","--ignore-user-config","--skip-git-repo-check",
        "--disable","shell_tool","--disable","unified_exec","--disable","apps","--disable","plugins",
        "-c",'web_search="disabled"',"-o",output,"-"]
      : ["-p",...override,"--no-session-persistence","--strict-mcp-config","--tools",""];
    const binary = codex ? process.env.AUTOGTM_CODEX ?? "codex" : "claude";
    const child = spawn(binary, args, { cwd, env:{ HOME, PATH, USER, LOGNAME, SHELL, TMPDIR, CODEX_HOME, CLAUDE_CONFIG_DIR }, timeout: 600_000, stdio:["pipe","pipe","ignore"] });
    const parts: Buffer[] = [];
    let bytes = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > 2_000_000) child.kill();
      else parts.push(chunk);
    });
    const done = once(child, "close");
    child.stdin.on("error", () => child.kill());
    child.stdin.end("Return only JSON without markdown. Do not invoke tools. Work solely from the provided evidence.\n" + prompt);
    const code:unknown = (await done)[0];
    requireThat(code === 0, "Agent unavailable or failed");
    const raw = codex ? await readFile(output,"utf8") : Buffer.concat(parts).toString("utf8");
    return JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*/i,"").replace(/\s*\x60{3}$/,""));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function work(workspace: Workspace, productId: string, value: unknown) {
  const options = parse(config,value);
  const limit = options.taskId ? 1 : options.turns ?? 1;
  const finished: unknown[] = [];
  while (finished.length < limit) {
    const tasks = queue(workspace.tables(productId), productId, workspace.now()).tasks;
    const batch = tasks.filter(task => (!options.audienceId || task.audienceId === options.audienceId) &&
      (options.taskId ? task.id === options.taskId : task.status === "available"))
      .slice(0,Math.min(options.parallel ?? 1, limit - finished.length));
    if (!batch.length) break;
    const outcomes = await Promise.allSettled(batch.map(async task => {
      const { token, taskId, prompt } = workspace.claim(productId, { agent: options.agent, taskId:task.id });
      try {
        const report = await infer(options.agent,prompt,options.model);
        return workspace.run(productId,"report",{ taskId, token, report });
      } catch {
        return workspace.run(productId,"report",{ taskId, token, report:{
          status:"blocked", deliverables:[], sources:[], gaps:["Agent failed or returned an invalid report."],
          nextStep:"Check local CLI authentication and task sources. Reclaim this task explicitly.",
        } });
      }
    }));
    for (const result of outcomes) {
      if (result.status === "fulfilled") finished.push(result.value);
      else finished.push({ status:"blocked", reason:"Quota or lease conflict. Check the plan." });
    }
  }
  return finished;
}
