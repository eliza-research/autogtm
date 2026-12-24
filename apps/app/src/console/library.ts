// spec/app/index.md, "Story: Browse the workspace"
import { Schema as S } from "effect";

const project = S.Struct({
  product: S.String, name: S.String, description: S.String, url: S.String, total: S.Int,
  sections: S.Array(S.Struct({ section: S.String, total: S.Int })),
});
const metadata = {
  id: S.Int, title: S.String, section: S.String, source: S.String, path: S.String, bytes: S.Int,
  format: S.Literals(["text", "json", "binary"]), digest: S.String,
};
const listing = S.Struct({ product: S.String, total: S.Int, items: S.Array(S.Struct(metadata)) });
const record = S.Struct({ ...metadata, product: S.String, text: S.NullOr(S.String), image: S.optionalKey(S.String.check(S.isPattern(/^data:image\/(png|jpeg);base64,/u))) });
export type Project = typeof project.Type;
export type Listing = typeof listing.Type;
export type Entry = typeof record.Type;

async function read(path: string): Promise<unknown> {
  const response = await fetch("/api/console/library" + path, { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error(response.status === 409
    ? "The stored file has changed. Check the source before reopening."
    : "Could not read this item from the local ledger.");
  return response.json();
}

export async function libraryProjects() {
  return S.decodeUnknownSync(S.Struct({ projects: S.Array(project) }))(await read("")).projects;
}

export async function libraryPage(product: string, section: string, q: string, page: number) {
  const params = new URLSearchParams({ section, q, page: String(page) });
  const data = S.decodeUnknownSync(listing)(await read("/" + encodeURIComponent(product) + "?" + params.toString()));
  if (data.product !== product) throw new Error("The selected project has changed.");
  return data;
}

export async function libraryItem(product: string, id: number) {
  const data = S.decodeUnknownSync(record)(await read("/" + encodeURIComponent(product) + "/" + id));
  if (data.product !== product || data.id !== id) throw new Error("The selected item has changed.");
  return data;
}
