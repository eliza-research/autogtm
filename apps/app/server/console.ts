// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createEngine, defaultDbPath, openDatabase, seedDemoWorkspace } from "@autogtm/engine";
import { createApiHandler } from "./api.ts";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export interface ConsoleServerOptions {
  readonly dbPath?: string;
  readonly port?: number;
  readonly seedDemo?: boolean;
  readonly distDir?: string;
}

function parseCliArgs(argv: readonly string[]): ConsoleServerOptions {
  let dbPath: string | undefined;
  let port = 4310;
  let seedDemo = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db" && argv[i + 1]) {
      dbPath = argv[i + 1];
      i += 1;
    } else if (arg === "--port" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1] ?? "", 10);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) port = parsed;
      i += 1;
    } else if (arg === "--seed-demo") {
      seedDemo = true;
    }
  }

  return { dbPath, port, seedDemo };
}

function serveStaticAsset(distDir: string, reqPath: string, res: http.ServerResponse): void {
  const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const candidate = path.join(distDir, safePath);
  const resolved = candidate.startsWith(distDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    ? candidate
    : path.join(distDir, "index.html");

  if (!fs.existsSync(resolved)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Build apps/app first with pnpm --filter @autogtm/app build");
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "cache-control": ext === ".html" ? "must-revalidate" : "public, max-age=31536000, immutable",
  });
  fs.createReadStream(resolved).pipe(res);
}

export function startConsoleServer(options: ConsoleServerOptions = {}) {
  const dbFile = options.dbPath ?? defaultDbPath();
  const port = options.port ?? 4310;
  const distDir = path.resolve(options.distDir ?? path.resolve(import.meta.dirname, "../dist"));
  const db = openDatabase(dbFile);
  if (options.seedDemo) {
    seedDemoWorkspace(db);
  }
  const engine = createEngine(db);
  const handleApi = createApiHandler(engine);

  const server = http.createServer((req, res) => {
    void handleApi(req, res).then((handled) => {
      if (handled) return;
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      serveStaticAsset(distDir, url.pathname, res);
    });
  });

  server.on("close", () => {
    engine.close();
  });

  return new Promise<{ readonly server: http.Server; readonly port: number; readonly url: string }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({ server, port: boundPort, url: `http://127.0.0.1:${boundPort}` });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  void startConsoleServer(opts).then(
    ({ url }) => {
      process.stdout.write(`AutoGTM v2 console listening on ${url}\n`);
    },
    (err: unknown) => {
      process.stderr.write(`AutoGTM v2 console failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}
