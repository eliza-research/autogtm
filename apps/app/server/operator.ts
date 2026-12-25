// spec/app/index.md, "Approval covers the text on the screen"
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const unnamed = "Add your name first. Every decision records who made it.";
export const operatorName = /^[a-z][a-z0-9-]{1,63}$/u;
interface Source { readonly dbPath: string; readonly operator?: string }
const file = ({ dbPath }: Source) => join(dirname(dbPath), "operator");

export function readOperator(source: Source) {
  const saved = existsSync(file(source)) ? readFileSync(file(source), "utf8").trim() : source.operator;
  return saved && operatorName.test(saved) ? saved : undefined;
}

export function saveOperator(source: Source, name: string) {
  writeFileSync(file(source), name + "\n", { mode: 0o600 });
}
