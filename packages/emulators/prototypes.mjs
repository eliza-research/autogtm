import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "playwright";
import "./shared.mjs";
import { inlinePolicy, prototypes, sharedStyle } from "../engine/src/html-kit.vibe";
import { inlineModel } from "../engine/src/lab-catalog.vibe";

if (process.argv.length !== 2) throw new Error("Usage: pnpm prototypes");
const folder = new URL("../../prototype/", import.meta.url);
function update(file, render) {
  const path = new URL(file, folder);
  const before = readFileSync(path, "utf8");
  const html = render(before);
  if (html !== before) writeFileSync(path, html);
}
for (const name of Object.keys(prototypes)) {
  update(name + ".html", before => {
    const style = /<style>[\s\S]*?<\/style>/u;
    if (!style.test(before)) throw new Error("prototype/" + name + ".html needs a shared <style>");
    const html = inlineModel(before.replace(style, () => "<style>" + sharedStyle(name) + "</style>"));
    const { policy, scripts } = inlinePolicy(html);
    const styled = html.replace(/style-src 'sha256-[^;"]*/u, () => "style-src " + policy);
    return scripts ? styled.replace(/script-src 'sha256-[^;"]*/u, () => "script-src " + scripts) : styled;
  });
}
const { demoPages, prototypeFile } = await import("../engine/src/demo-pages.vibe");
const { unsubscribePrototype } = await import("../engine/src/unsubscribe-http.vibe");
for (const [name, html] of demoPages(prototypeFile)) update(name, () => html);
update("unsubscribe.html", unsubscribePrototype);
const { labPrototype, startLab } = await import("../engine/src/lab.vibe");
update("lab.html", labPrototype);
const { coveragePrototype } = await import("../engine/src/lab-report.vibe");
update("coverage.html", coveragePrototype);
const { capturePages } = await import("../engine/test/lab-archive.vibe");
const archive = capturePages();
const labServer = await startLab();
try {
  const session = await request.newContext({ baseURL: labServer.origin, extraHTTPHeaders: { origin: labServer.origin }, maxRedirects: 0 });
  try {
    const path = "/instagram/feed";
    async function recordPage() {
      const response = await session.get(path);
      if (response.status() !== 200) throw new Error("Unexpected archive response " + response.status());
      archive.record({ path, status: response.status(), html: await response.text() });
    }
    await recordPage();
    for (const action of ["login", "verify", "allow"]) {
      const response = await session.post("/instagram/access/" + action, { form: {} });
      if (response.status() !== 303 || response.headers().location !== path) throw new Error("Refused archive step " + action);
    }
    await recordPage();
    await archive.includeMedia(labServer.origin, session);
    update("pages.html", () => archive.render(false));
  } finally {
    await session.dispose();
  }
} finally {
  await labServer.close();
}
for (const name of Object.keys(prototypes)) {
  const html = readFileSync(new URL(name + ".html", folder));
  process.stdout.write("prototype/" + name + ".html " + createHash("sha256").update(html).digest("hex") + "\n");
}
