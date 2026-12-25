// spec/app/index.md, "Approval covers the text on the screen"
const internalLine = /^\s*(?:Target|Subject|Claims|Route|Depends on|Needs (?:IR\/)?Legal Review|Needs IR Review)\s*:/iu;
const cleared = /^\s*Needs (?:IR\/Legal|Legal|IR) Review\s*:\s*NO\b/iu;
const open = /^\s*(?:Depends on|Needs (?:IR\/Legal|Legal|IR) Review)\s*:/iu;
const marker = /\[(?:OWNER|ENG|LEGAL|IR|PR|SALES|TODO|TBD)\b[^\]]*\]/iu;
const passed = /\[(?:IR|LEGAL) CLEAR\]/giu;
const firstReply = /(?:^|\n)[ \t]*(?:first\s*reply|reply\s*#?1)[ \t]*:[ \t]*/iu;

export interface PostText {
  readonly post: string;
  readonly firstReply: string;
  readonly internal: readonly string[];
  readonly unresolved: string;
}

export function readPost(body: string): PostText {
  const lines = body.split(/\r?\n/u);
  const hidden = (line: string) => internalLine.test(line) || marker.test(line);
  const internal = lines.filter(hidden).map(line => line.trim());
  const unresolved = internal.find(line => open.test(line) && !cleared.test(line) || marker.test(line.replace(passed, ""))) ?? "";
  const clean = lines.filter(line => !hidden(line)).join("\n").replace(/\n{3,}/gu, "\n\n").trim();
  const split = firstReply.exec(clean);
  return split
    ? { internal, unresolved, post: clean.slice(0, split.index).trim(), firstReply: clean.slice(split.index + split[0].length).trim() }
    : { internal, unresolved, post: clean, firstReply: "" };
}

const teams: Partial<Record<string, string>> = {
  owner: "The owner", eng: "Engineering", legal: "Legal", ir: "Investor relations", pr: "The press team", sales: "Sales",
};
const tag = /\[([a-z]+)\b[\s:,-]*([^\]]*)\]/iu;
const review = /^\s*Needs (?:IR\/)?(Legal|IR) Review\s*:\s*(?:yes\b[\s:,-]*)?(.*)$/iu;
const waitsFor = /^\s*Depends on\s*:\s*(.*)$/iu;

export function settleFirst(unresolved: string) {
  const [, team = "", topic = ""] = review.exec(unresolved) ?? tag.exec(unresolved.replace(passed, "")) ?? [];
  const other = waitsFor.exec(unresolved)?.[1];
  const about = topic.trim() ? ": " + topic.trim().replace(/[.\s]+$/u, "") : "";
  const who = teams[team.toLowerCase()];
  const first = other ? "This waits for " + other.replace(/[.\s]+$/u, "") + "." : who ? who + " must check this first" + about + "." : "Finish this first" + about + ".";
  return first + (who && !other ? " When they have, skip" : " Then skip") + " this and prepare the post again without that line.";
}
