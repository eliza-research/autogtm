// spec/engine/index.md, "Story: Configure composable project modules"
import path from "node:path";
import { defaultCliIo, runAutoGtmCli } from "./index.ts";

const rootDir = path.resolve(import.meta.dirname, "../../..");

process.exitCode = await runAutoGtmCli(process.argv.slice(2), {
  rootDir,
  io: defaultCliIo,
});
