import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { checkout, shared } from "./shared.mjs";

const motion = process.argv[2] === "--motion";
const pilot = process.argv[2] === "--pilot";
if (pilot && (process.argv.length !== 4 || !["onboarding", "buyers", "placements", "interviews", "candidates", "tenders"].includes(process.argv[3]))) {
  throw new Error("Usage: pnpm qa:pilot <onboarding|buyers|placements|interviews|candidates|tenders>");
}
if (motion && (process.argv.length !== 4 || !["job", "recruit", "fundraise", "gpu"].includes(process.argv[3]))) {
  throw new Error("Usage: pnpm qa:motion <job|recruit|fundraise|gpu>");
}
if (!motion && !pilot && process.argv.length > 3) throw new Error("Usage: pnpm qa:offline [scenario.json]");
const root = fileURLToPath(new URL("../../", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "autogtm-offline-"));
const full = process.argv[2] === "--full";
const pack = process.argv[2] === "--pack";
const register = import.meta.resolve("vibelang/register");
function resolveWorkers() {
  if (pack) return "1";
  const configured = Number.parseInt(process.env.VITEST_MAX_WORKERS ?? "", 10);
  if (Number.isInteger(configured) && configured >= 1) return String(configured);
  return String(Math.min(2, Math.max(1, availableParallelism())));
}
const program = motion ? [process.execPath, join(root, "packages/emulators/motion.mjs"), process.argv[3]] :
  pilot ? [process.execPath, "--import", register, join(root, "packages/emulators/pilots", process.argv[3] + ".mjs")] :
  process.argv[2] === "--social" ? [process.execPath, "--import", join(root, "packages/emulators/mastodon-compat.mjs"), join(root, "packages/emulators/bluesky-compat.mjs")] :
  process.argv[2] === "--examples" ? [process.execPath, "--import", register, join(root, "packages/emulators/traffic.mjs"), "--examples"] :
  !pack && !full && process.argv[2] ? [process.execPath, "--import", register, join(root, "packages/emulators/scenario.mjs"), resolve(process.argv[2])] :
  [process.execPath, join(root, "node_modules/vitest/vitest.mjs"), "run", ...(pack ? ["test/lab.test.vibe"] : []), "--maxWorkers", resolveWorkers(), "--reporter", "verbose"];
const browserCache = chromium.executablePath().split(/[/\\]chromium-\d+[/\\]/)[0];
const env = {
  ...(pack || full ? { AUTOGTM_QA_PACK: "1" } : {}),
  HOME: home, TMPDIR: home, CI: "true", LANG: "C.UTF-8", TZ: "UTC",
  NODE_COMPILE_CACHE: join(home, "modules"),
  PATH: [dirname(process.execPath), join(root, "node_modules/.bin"), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"].join(":"),
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || browserCache,
};
function run(args) {
  const result = spawnSync(args[0], args.slice(1), { cwd: pilot ? root : join(root, "packages/engine"), env, stdio: pack ? ["ignore", 2, 2] : "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  if (pack && result.status === 0) process.stdout.write(readFileSync(join(home, "inspection.html")));
}

try {
  process.stderr.write("Verified shared emulators · " + shared.revision + "\n");
  if (full || !process.argv[2]) env.VIBESTACK_EMULATORS_DIR = checkout;
  if (process.platform === "darwin") {
    const policy = '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))';
    run(["/usr/bin/sandbox-exec", "-p", policy, ...program]);
  } else if (process.platform === "linux") {
    const isolated = Object.entries(networkInterfaces()).every(([name, rows]) => name === "lo" && rows.every(row => row.internal));
    const verify = 'test "$(ls /sys/class/net 2>/dev/null || true)" != "" && test "$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d "[:space:]")" = lo || exit 70; echo "AutoGTM QA · network interfaces limited to lo" >&2; exec "$@"';
    const check = ["/bin/sh", "-ec", verify, "offline", ...program];
    const setup = "/usr/sbin/ip link set lo up";
    if (isolated) run(check);
    else if (spawnSync("/usr/bin/unshare", ["--user", "--map-root-user", "--net", "/bin/sh", "-ec", setup], { stdio: "ignore" }).status === 0) {
      run(["/usr/bin/unshare", "--user", "--map-root-user", "--net", "/bin/sh", "-ec", setup + '; exec "$@"', "setup", ...check]);
    } else {
      const reset = 'uid="$1"; gid="$2"; shift 2; exec /usr/bin/setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs --bounding-set=-all /usr/bin/env -i "$@"';
      const values = Object.entries(env).map(([name, value]) => name + "=" + value);
      const sudo = process.getuid() === 0 ? [] : ["/usr/bin/sudo", "-n"];
      run([...sudo, "/usr/bin/unshare", "--net", "/bin/sh", "-ec", setup + "; " + reset, "setup",
        String(process.getuid()), String(process.getgid()), ...values, ...check]);
    }
  } else throw new Error("Use the Linux test box for offline QA");
} finally {
  rmSync(home, { force: true, recursive: true });
}
