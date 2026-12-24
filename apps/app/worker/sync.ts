// spec/app/sync.md, "Story: Keep shared projects on a server"
import { copyFits, mayGrow, mayStart, mayUpload, ownerOnly, readAnswer, uploadAnswer } from "../gen/app__sync.ts";

interface Statement {
  bind(...values: (string | number | ArrayBuffer)[]): Statement;
  first(): Promise<Record<string, unknown> | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}
interface Env { DB: Database }
interface Project { access: string; owner: string; version: string; bytes: number }

const PART = 1024 * 1024;
const DAY = 86_400_000;
const UPLOAD = 120_000;
const digestPattern = /^[a-f0-9]{64}$/u;
const headers = {
  "autogtm-sync": "1",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'",
  "x-content-type-options": "nosniff",
};
const reply = (status: number, message: string) => Response.json({ message }, { status, headers });
const missing = () => reply(readAnswer(false, false), "No shared project matches this ID and key");
const changed = () => reply(412, "The shared copy changed. Merge again");

async function sha256(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function find(db: Database, id: string): Promise<Project | undefined> {
  const row = await db.prepare("SELECT access, owner, version, bytes FROM projects WHERE id=?").bind(id).first();
  return row ? { access: String(row.access), owner: String(row.owner), version: String(row.version), bytes: Number(row.bytes) } : undefined;
}

async function held(db: Database) {
  const row = await db.prepare("SELECT (SELECT coalesce(sum(bytes), 0) FROM projects) + (SELECT coalesce(sum(bytes), 0) FROM uploads) AS bytes").first();
  return Number(row?.bytes ?? 0);
}

const sizeOf = (request: Request) => Number(request.headers.get("content-length") ?? "0");

function source(request: Request) {
  const address = request.headers.get("cf-connecting-ip") ?? "local";
  if (!address.includes(":")) return address;
  const [head, tail] = address.split("::").map(part => part.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).join(":");
}

async function sweep(db: Database, now: number) {
  await db.batch([
    db.prepare("DELETE FROM chunks WHERE upload IN (SELECT id FROM uploads WHERE started<?)").bind(now - UPLOAD),
    db.prepare("DELETE FROM uploads WHERE started<?").bind(now - UPLOAD),
    db.prepare("DELETE FROM starts WHERE day<?").bind(Math.floor(now / DAY)),
  ]);
}

async function counted(db: Database, day: number, key: string, allowed: (total: number) => boolean) {
  const row = await db.prepare("INSERT INTO starts(day, source, total) VALUES(?, ?, 1) ON CONFLICT(day, source) DO UPDATE SET total=total+1 RETURNING total")
    .bind(day, key).first();
  return allowed(Number(row?.total ?? 0) - 1);
}

async function begin(db: Database, request: Request, now: number) {
  const day = Math.floor(now / DAY);
  const key = await sha256(`${String(day)} ${source(request)}`);
  const stored = await held(db);
  return await counted(db, day, key, total => mayStart(total, stored));
}

async function receive(db: Database, body: ReadableStream<Uint8Array>, upload: string, expected: number) {
  const reader = body.getReader();
  const part = new Uint8Array(Math.min(PART, expected));
  let used = 0, total = 0, count = 0;
  const flush = async () => {
    const { meta } = await db.prepare("INSERT INTO chunks(upload, part, data) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM uploads WHERE id=?)")
      .bind(upload, count, part.slice(0, used).buffer, upload).run();
    count++;
    used = 0;
    return meta.changes === 1;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > expected) {
      await reader.cancel();
      return false;
    }
    let offset = 0;
    while (offset < value.byteLength) {
      const taken = Math.min(part.byteLength - used, value.byteLength - offset);
      part.set(value.subarray(offset, offset + taken), used);
      used += taken;
      offset += taken;
      if (used === part.byteLength && !await flush()) {
        await reader.cancel();
        return false;
      }
    }
  }
  if (used && !await flush()) return false;
  return total === expected;
}

const discard = (db: Database, upload: string) => db.batch([
  db.prepare("DELETE FROM chunks WHERE upload=?").bind(upload),
  db.prepare("DELETE FROM uploads WHERE id=?").bind(upload),
]);

// spec/app/sync.md, "An upload replaces only the copy it was made from"
async function put(db: Database, id: string, proof: string, request: Request) {
  const now = Date.now();
  const first = request.headers.get("if-none-match") === "*";
  const base = /^"([a-f0-9-]{36})"$/u.exec(request.headers.get("if-match") ?? "")?.[1];
  const owner = request.headers.get("autogtm-owner") ?? "";
  const replacement = request.headers.get("autogtm-access") ?? "";
  const bytes = sizeOf(request);
  if (!first && !base) return reply(428, "Name the version this copy was made from");
  if (!request.body || !Number.isSafeInteger(bytes) || !copyFits(bytes)) return reply(413, "A shared copy can hold 16 MiB");
  await sweep(db, now);
  const project = await find(db, id);
  if (!project && await db.prepare("SELECT 1 AS removed FROM removed WHERE id=?").bind(id).first()) return missing();
  const answer = uploadAnswer(!!project, project?.access === proof, first, project?.version === base);
  if (answer === 404) return missing();
  if (answer === 412) return changed();
  if (first && !digestPattern.test(owner)) return reply(400, "Send the owner digest with a first copy");
  if (replacement && !(digestPattern.test(replacement) && ownerOnly(!!project, project?.owner === await sha256(owner)))) return missing();
  if (project ? !mayGrow(project.bytes, bytes, bytes > project.bytes ? await held(db) : 0) : !await begin(db, request, now)) {
    return reply(507, "This server is not taking more right now. Try tomorrow or use your own server");
  }
  const byOwner = project ? project.owner === await sha256(owner) : true;
  if (project && !await counted(db, Math.floor(now / DAY), byOwner ? id + " owner" : id, mayUpload)) return reply(429, "This project synced too often today");
  const version = crypto.randomUUID();
  const { meta } = await db.prepare("INSERT INTO uploads(id, project, owner, bytes, started) SELECT ?, ?, ?, ?, ? " +
    "WHERE (SELECT count(*) FROM uploads WHERE project=? AND (owner<>'')=?)<4")
    .bind(version, id, byOwner ? project?.owner ?? owner : "", bytes, now, id, byOwner ? 1 : 0).run();
  if (!meta.changes) return reply(409, "Other uploads of this project are still arriving");
  try {
    if (!await receive(db, request.body, version, bytes)) {
      await discard(db, version);
      return reply(400, "The upload was cut short");
    }
    const write = project
      ? db.prepare("UPDATE projects SET version=?, bytes=?, updated=?, access=? WHERE id=? AND version=? AND access=? AND EXISTS (SELECT 1 FROM uploads WHERE id=?)")
        .bind(version, bytes, now, replacement || project.access, id, project.version, proof, version)
      : db.prepare("INSERT INTO projects(id, access, owner, version, bytes, updated) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM uploads WHERE id=?) ON CONFLICT(id) DO NOTHING")
        .bind(id, proof, owner, version, bytes, now, version);
    const kept = "(SELECT version FROM projects WHERE id=?)";
    await db.batch([
      write,
      db.prepare(`DELETE FROM chunks WHERE upload=? AND upload IS NOT ${kept}`).bind(project?.version ?? version, id),
      db.prepare(`DELETE FROM chunks WHERE upload=? AND upload IS NOT ${kept}`).bind(version, id),
      db.prepare("DELETE FROM uploads WHERE id=?").bind(version),
    ]);
  } catch (error) {
    if ((await find(db, id))?.version !== version) {
      await discard(db, version);
      throw error;
    }
  }
  if ((await find(db, id))?.version !== version) return changed();
  return Response.json({ bytes }, { status: answer, headers: { ...headers, etag: `"${version}"` } });
}

// spec/app/sync.md, "A copy is opened only with proof of its key"
async function get(db: Database, id: string, proof: string) {
  const project = await find(db, id);
  if (!project || readAnswer(true, project.access === proof) !== 200) return missing();
  let part = 0, sent = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const row = await db.prepare("SELECT data FROM chunks WHERE upload=? AND part=?").bind(project.version, part).first();
      if (!row) {
        controller.error(new Error("The shared copy changed while it was read"));
        return;
      }
      const data = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data as number[]);
      part++;
      sent += data.byteLength;
      controller.enqueue(data);
      if (sent >= project.bytes) controller.close();
    },
  });
  return new Response(body, { headers: {
    ...headers, "content-type": "application/octet-stream", "autogtm-bytes": String(project.bytes), etag: `"${project.version}"`,
  } });
}

// spec/app/sync.md, "Only the owner code deletes a copy or replaces its key"
async function remove(db: Database, id: string, proof: string) {
  const project = await find(db, id);
  if (project && !ownerOnly(true, project.owner === proof)) return missing();
  const removed = await db.batch([
    db.prepare("DELETE FROM chunks WHERE upload IN (SELECT id FROM uploads WHERE project=? AND owner=?)").bind(id, proof),
    db.prepare("DELETE FROM uploads WHERE project=? AND owner=?").bind(id, proof),
    db.prepare("DELETE FROM chunks WHERE upload=(SELECT version FROM projects WHERE id=? AND owner=?)").bind(id, proof),
    db.prepare("INSERT INTO removed(id) SELECT id FROM projects WHERE id=? AND owner=?").bind(id, proof),
    db.prepare("DELETE FROM projects WHERE id=? AND owner=?").bind(id, proof),
  ]);
  if (!removed.some(({ meta }) => meta.changes)) return missing();
  return Response.json({ deleted: true }, { headers });
}

export default {
  async fetch(request: Request, { DB }: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const id = /^\/api\/sync\/([a-f0-9]{32})$/u.exec(pathname)?.[1];
    if (!id) return reply(404, "Unknown address");
    const token = /^Bearer ([a-f0-9]{64})$/u.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token) return missing();
    const proof = await sha256(token);
    try {
      if (request.method === "GET") return await get(DB, id, proof);
      if (request.method === "PUT") {
        const answer = await put(DB, id, proof, request);
        if (!request.bodyUsed && copyFits(sizeOf(request))) await request.body?.pipeTo(new WritableStream());
        return answer;
      }
      if (request.method === "DELETE") return await remove(DB, id, proof);
      return reply(405, "Use GET, PUT or DELETE");
    } catch {
      return reply(503, "The sync server could not finish. Try again");
    }
  },
};
