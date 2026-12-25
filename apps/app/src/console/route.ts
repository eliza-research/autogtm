// spec/app/index.md, "Six steps lead from a segment to a result"
import { isSection } from "../../gen/app.ts";

export const sections = [["segments", "Segments"], ["companies", "Companies"], ["people", "People"], ["warm-up", "Warm up"],
  ["email", "Email"], ["results", "Results"]] as const;
export const inboxTabs = [["check", "Check first"], ["reply", "Reply"], ["approve", "Approve"], ["click", "Send by hand"], ["sent", "Sent"]] as const;
export type Section = typeof sections[number][0] | "posts";
export type InboxTab = "todo" | typeof inboxTabs[number][0];

export type Route =
  | { readonly screen: "today" }
  | { readonly screen: "project"; readonly project: string; readonly section: Section }
  | { readonly screen: "inbox"; readonly project: string; readonly tab: InboxTab; readonly item: string }
  | { readonly screen: "setup"; readonly project: string; readonly account: string };

const plain = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return "";
  }
};

export function readRoute(hash: string): Route {
  const [screen, project = "", part = "", item = ""] = hash.replace(/^#\/?/u, "").split("/").map(plain);
  if (screen === "project" && project) {
    const section = part === "posts" ? "posts" : isSection(part) ? sections.find(([id]) => id === part)?.[0] : undefined;
    return { screen, project, section: section ?? "segments" };
  }
  if (screen === "inbox") {
    return { screen, project: project === "all" ? "" : project, tab: inboxTabs.find(([id]) => id === part)?.[0] ?? "todo", item };
  }
  return screen === "setup" ? { screen, project, account: part } : { screen: "today" };
}

const link = (...parts: string[]) => "#/" + parts.map(encodeURIComponent).join("/");
export const toProject = (project: string, section: Section = "segments") => link("project", project, section);
export const toHome = ({ id, step }: { readonly id: string; readonly step: Section }) => toProject(id, step);
export const toInbox = (project = "", tab: InboxTab = "todo", item = "") =>
  link("inbox", project || "all", tab, ...(item ? [item] : []));
export const toSetup = (project = "", account = "") => project ? link("setup", project, ...(account ? [account] : [])) : link("setup");
