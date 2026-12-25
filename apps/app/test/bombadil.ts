// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
export * from "@antithesishq/bombadil/browser/defaults";

const onePage = extract(({ document }) => document.querySelectorAll("main").length <= 1);

const storedViewSafe = extract(({ window }) => {
  const raw = window.localStorage.getItem("view");
  if (!raw) return true;
  const parsed = JSON.parse(raw) as { surface?: unknown; armed?: unknown };
  return typeof parsed.surface === "string" && parsed.armed === false;
});

export const oneWorkspacePage = always(() => onePage.current);

export const storedViewStaysDisarmed = always(() => storedViewSafe.current);
