// spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { wait } from "../core/wait.ts";
import { createPostizBridge } from "./bridge.ts";

export const POSTIZ_PORT = 4007;
const PROJECT = "autogtm-postiz";
const START_TIMEOUT_MS = 300_000;
const START_POLL_MS = 2_000;
const SERVER_ERROR = 500;
const SECRET_BYTES = 48;
const SHOWN_LINES = 12;

export interface CommandResult {
  code: number;
  output: string;
}
export type RunCommand = (command: string, args: readonly string[]) => Promise<CommandResult>;

export interface PostizStackOptions {
  port?: number;
  dir?: string;
  fetchImpl?: typeof fetch;
  runCommand?: RunCommand;
  startTimeoutMs?: number;
}

export interface PostizStackReport {
  started: boolean;
  url: string;
  dir: string;
  composeFile: string;
  envFile: string;
  command: string;
  note?: string;
  error?: string;
}

const PROVIDER_KEYS = [
  "X_API_KEY",
  "X_API_SECRET",
  "X_OAUTH_VERSION",
  "X_CLIENT_ID",
  "X_CLIENT_SECRET",
  "LINKEDIN_CLIENT_ID",
  "LINKEDIN_CLIENT_SECRET",
  "FACEBOOK_APP_ID",
  "FACEBOOK_APP_SECRET",
  "INSTAGRAM_APP_ID",
  "INSTAGRAM_APP_SECRET",
  "THREADS_APP_ID",
  "THREADS_APP_SECRET",
  "YOUTUBE_CLIENT_ID",
  "YOUTUBE_CLIENT_SECRET",
  "TIKTOK_CLIENT_ID",
  "TIKTOK_CLIENT_SECRET",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_ACCESS_KEY",
  "CLOUDFLARE_SECRET_ACCESS_KEY",
  "CLOUDFLARE_BUCKETNAME",
  "CLOUDFLARE_BUCKET_URL",
  "CLOUDFLARE_REGION",
] as const;

const TEMPORAL_CONFIG = `limit.maxIDLength:
  - value: 255
    constraints: {}
system.forceSearchAttributesCacheRefreshOnRead:
  - value: true
    constraints: {}
`;

function writeEnvFile(): string {
  return [
    "# Postiz settings of this computer. AutoGTM wrote this file once and never changes it.",
    "# Add the keys of your own developer apps below, then run: gtm postiz start",
    "# Each platform's steps: https://docs.postiz.com/providers",
    `JWT_SECRET=${randomBytes(SECRET_BYTES).toString("base64url")}`,
    "STORAGE_PROVIDER=local",
    ...PROVIDER_KEYS.map((name) => `${name}=`),
    "",
  ].join("\n");
}

function writeComposeFile(port: number): string {
  const url = `http://localhost:${port}`;
  return `name: ${PROJECT}
services:
  postiz:
    image: ghcr.io/gitroomhq/postiz-app:latest
    restart: unless-stopped
    env_file: ./postiz.env
    environment:
      MAIN_URL: '${url}'
      FRONTEND_URL: '${url}'
      NEXT_PUBLIC_BACKEND_URL: '${url}/api'
      BACKEND_INTERNAL_URL: 'http://localhost:3000'
      DATABASE_URL: 'postgresql://postiz-user:postiz-password@postiz-postgres:5432/postiz-db-local'
      REDIS_URL: 'redis://postiz-redis:6379'
      TEMPORAL_ADDRESS: 'temporal:7233'
      IS_GENERAL: 'true'
      DISABLE_REGISTRATION: 'true'
      RUN_CRON: 'true'
      UPLOAD_DIRECTORY: '/uploads'
      NEXT_PUBLIC_UPLOAD_DIRECTORY: '/uploads'
      NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY: '/uploads'
      API_LIMIT: 90
    volumes:
      - postiz-config:/config/
      - postiz-uploads:/uploads/
    ports:
      - '127.0.0.1:${port}:5000'
    depends_on:
      postiz-postgres:
        condition: service_healthy
      postiz-redis:
        condition: service_healthy
      temporal:
        condition: service_healthy
  postiz-postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: postiz-password
      POSTGRES_USER: postiz-user
      POSTGRES_DB: postiz-db-local
    volumes:
      - postiz-postgres:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U postiz-user -d postiz-db-local']
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s
  postiz-redis:
    image: redis:7.2
    restart: unless-stopped
    volumes:
      - postiz-redis:/data
    healthcheck:
      test: ['CMD-SHELL', 'redis-cli ping | grep -q PONG']
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 5s
  temporal-elasticsearch:
    image: elasticsearch:7.17.27
    restart: unless-stopped
    environment:
      - cluster.routing.allocation.disk.threshold_enabled=true
      - cluster.routing.allocation.disk.watermark.low=512mb
      - cluster.routing.allocation.disk.watermark.high=256mb
      - cluster.routing.allocation.disk.watermark.flood_stage=128mb
      - discovery.type=single-node
      - ES_JAVA_OPTS=-Xms256m -Xmx256m
      - xpack.security.enabled=false
    volumes:
      - temporal-elasticsearch:/usr/share/elasticsearch/data
    healthcheck:
      test: ['CMD-SHELL', 'curl -fsS "http://localhost:9200/_cluster/health?wait_for_status=yellow&timeout=5s" || exit 1']
      interval: 10s
      timeout: 10s
      retries: 10
      start_period: 60s
  temporal-postgresql:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_PASSWORD: temporal
      POSTGRES_USER: temporal
    volumes:
      - temporal-postgres:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U temporal']
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s
  temporal:
    image: temporalio/auto-setup:1.28.1
    restart: unless-stopped
    depends_on:
      temporal-postgresql:
        condition: service_healthy
      temporal-elasticsearch:
        condition: service_healthy
    environment:
      - DB=postgres12
      - DB_PORT=5432
      - POSTGRES_USER=temporal
      - POSTGRES_PWD=temporal
      - POSTGRES_SEEDS=temporal-postgresql
      - DYNAMIC_CONFIG_FILE_PATH=config/dynamicconfig/development-sql.yaml
      - ENABLE_ES=true
      - ES_SEEDS=temporal-elasticsearch
      - ES_VERSION=v7
      - TEMPORAL_NAMESPACE=default
    volumes:
      - ./dynamicconfig:/etc/temporal/config/dynamicconfig
    healthcheck:
      test: ['CMD', 'temporal', 'operator', 'cluster', 'health', '--address', 'temporal:7233']
      interval: 10s
      timeout: 5s
      retries: 10
      start_period: 30s
volumes:
  postiz-config:
  postiz-uploads:
  postiz-postgres:
  postiz-redis:
  temporal-postgres:
  temporal-elasticsearch:
`;
}

const runWithSpawn: RunCommand = (command, args) =>
  new Promise((done) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (err) => done({ code: 1, output: err.message }));
    child.on("close", (code) => done({ code: code ?? 1, output }));
  });

function lastLines(output: string): string {
  return output.trim().split("\n").slice(-SHOWN_LINES).join("\n");
}

function describeStack(options: PostizStackOptions) {
  const port = options.port ?? POSTIZ_PORT;
  const dir = resolve(options.dir ?? join(homedir(), ".autogtm", "postiz"));
  const composeFile = join(dir, "docker-compose.yaml");
  return { port, dir, composeFile, envFile: join(dir, "postiz.env"), url: `http://localhost:${port}`, compose: ["compose", "-p", PROJECT, "-f", composeFile] };
}

async function answers(url: string, fetchImpl: typeof fetch | undefined): Promise<boolean> {
  const { status } = await createPostizBridge({ baseUrl: url, ...(fetchImpl ? { fetchImpl } : {}) }).ping();
  return status > 0 && status < SERVER_ERROR;
}

export function readPostizSettings(options: PostizStackOptions = {}): { envFile: string; written: boolean; set: string[]; storesFilesPublicly: boolean } {
  const { envFile } = describeStack(options);
  const lines = existsSync(envFile) ? readFileSync(envFile, "utf8").split("\n") : [];
  const values = new Map(lines.flatMap((line) => (/^[A-Z0-9_]+=/.test(line) ? [[line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim()] as const] : [])));
  return {
    envFile,
    written: lines.length > 0,
    set: PROVIDER_KEYS.filter((name) => (values.get(name) ?? "").replaceAll(/^["']|["']$/g, "") !== ""),
    storesFilesPublicly: (values.get("STORAGE_PROVIDER") ?? "").replaceAll(/["']/g, "") === "cloudflare",
  };
}

export async function startPostizStack(options: PostizStackOptions = {}): Promise<PostizStackReport> {
  const stack = describeStack(options);
  const run = options.runCommand ?? runWithSpawn;
  const command = `docker ${[...stack.compose, "up", "-d"].join(" ")}`;
  const report = { url: stack.url, dir: stack.dir, composeFile: stack.composeFile, envFile: stack.envFile, command };
  const installed = await run("docker", ["compose", "version"]);
  if (installed.code !== 0) {
    return { ...report, started: false, error: "Docker was not found. Postiz runs in Docker: install Docker Desktop, open it, and run gtm postiz start again" };
  }
  const running = await run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  if (running.code !== 0) {
    return { ...report, started: false, error: "Docker is installed but not running. Open Docker Desktop, wait until it says it is running, and run gtm postiz start again" };
  }
  mkdirSync(join(stack.dir, "dynamicconfig"), { recursive: true });
  writeFileSync(join(stack.dir, "dynamicconfig", "development-sql.yaml"), TEMPORAL_CONFIG);
  writeFileSync(stack.composeFile, writeComposeFile(stack.port));
  if (!existsSync(stack.envFile)) writeFileSync(stack.envFile, writeEnvFile(), { mode: 0o600 });
  const up = await run("docker", [...stack.compose, "up", "-d"]);
  if (up.code !== 0) return { ...report, started: false, error: `Docker could not start Postiz:\n${lastLines(up.output)}` };
  const timeoutMs = options.startTimeoutMs ?? START_TIMEOUT_MS;
  for (let waitedMs = 0; waitedMs <= timeoutMs; waitedMs += START_POLL_MS) {
    if (await answers(stack.url, options.fetchImpl)) {
      return { ...report, started: true, note: `Postiz runs at ${stack.url}. Sign up there once (the first account owns it), copy the key under Settings, Developers, Public API, and give it to gtm postiz connect` };
    }
    await wait(START_POLL_MS);
  }
  return { ...report, started: false, error: `Postiz was started but does not answer at ${stack.url} yet. Its first start takes several minutes. Look with: docker ${[...stack.compose, "logs", "--tail", "40", "postiz"].join(" ")}` };
}

export async function stopPostizStack(options: PostizStackOptions = {}): Promise<{ stopped: boolean; command: string; error?: string }> {
  const stack = describeStack(options);
  const command = `docker ${[...stack.compose, "stop"].join(" ")}`;
  if (!existsSync(stack.composeFile)) return { stopped: false, command, error: `No Postiz was set up in ${stack.dir}. Nothing was stopped` };
  const stop = await (options.runCommand ?? runWithSpawn)("docker", [...stack.compose, "stop"]);
  return stop.code === 0 ? { stopped: true, command } : { stopped: false, command, error: lastLines(stop.output) };
}
