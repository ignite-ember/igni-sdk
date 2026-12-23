// What the runners share: the stack (igni's backend, the host's backend, the
// page), a page in Chromium, and one line per scenario.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = dirname(fileURLToPath(import.meta.url));
const SDK = join(HERE, "..", "..");
const PAGE = `http://localhost:${process.env.PAGE_PORT ?? 5299}`;
export const HOST = `http://localhost:${process.env.HOST_PORT ?? 8787}`;
export const SHOTS = process.env.E2E_SHOTS ?? join(HERE, "shots");
const VIDEO = process.env.E2E_VIDEO;
mkdirSync(SHOTS, { recursive: true });

const children = [];
const results = [];
export let project = process.env.E2E_PROJECT;
let home = process.env.E2E_HOME;

function start(cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  child.log = () => log;
  children.push(child);
  return child;
}

export async function until(check, what, timeout = 30_000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** What the VM's igni server signs next; set by `stack({ vm })`. */
let policy = null;

/** Where that igni server is, to `sign` from another process. */
export const policyUrl = () => policy?.url ?? null;

/** Change the VM's signed policy (`workspace`, `allow_terminal`, `down`, `grouped`); igni polls it every second. */
export async function sign(change) {
  const res = await fetch(`${policy.url}/control`, { method: "POST", body: JSON.stringify(change) });
  if (!res.ok) throw new Error(`the stand-in igni server answered ${res.status}`);
}

/**
 * Start igni's backend, the host's backend and the page. Left alone it is igni on
 * a person's own machine, with a host that opens the files (`opens`, the parts it
 * says yes to). With `vm` ("person" or "app") igni is in a cloud VM whose policy
 * `sign` changes; `server` ({ url, token }) names a real igni server instead.
 */
export async function stack({ vm = null, server = null, opens = "files" } = {}) {
  if (process.env.E2E_REUSE === "1") {
    if (!project) throw new Error("E2E_REUSE needs E2E_PROJECT");
    return;
  }
  const core = process.env.IGNI_CORE_DIR;
  if (!core) throw new Error("IGNI_CORE_DIR names an igni-core checkout (uv sync done)");
  const scratch = mkdtempSync(join(tmpdir(), "igni-e2e-"));
  project = join(scratch, "project");
  home = join(scratch, "home");
  mkdirSync(project);
  mkdirSync(home);
  const env = { ...process.env, HOME: home };
  delete env.IGNI_PARENT_PID;
  delete env.IGNI_WS_TOKEN;
  if (vm) {
    // igni in a VM takes no token of its own, and polls its igni server; here every second.
    Object.assign(env, { E2E_VM: "1", IGNI_DEV_NO_WS_TOKEN: "1" });
    policy = server ?? (await standIn(core, vm));
    mkdirSync(join(home, ".igni"));
    writeFileSync(join(home, ".igni", "config.yaml"), JSON.stringify({ api_url: policy.url, group_policy: { poll_seconds: 1 } }));
    writeFileSync(join(home, ".igni", "credentials.json"), JSON.stringify({ access_token: policy.token, email: "" }), { mode: 0o600 });
  }
  // A folder is never trusted until someone says so; this one is the test's own.
  const trust = start("uv", ["run", "--quiet", "--project", core, "igni", "trust", project], { env, cwd: core });
  await new Promise((resolve) => trust.on("exit", resolve));
  const backend = start("uv", ["run", "--quiet", "--project", core, "python", join(HERE, "backend.py"), project], { env, cwd: core });
  await until(() => existsSync(join(project, ".e2e-ready")), "igni's backend", 120_000).catch((e) => {
    throw new Error(`${e.message}\n${backend.log()}`);
  });
  const host = start(join(HERE, "node_modules", ".bin", "tsx"), [join(HERE, "host.ts")], {
    env: { ...env, IGNI_PROJECT_DIR: project, ...(vm ? {} : { HOST_OPENS: opens }) },
  });
  await until(() => host.log().includes("host on"), "the host", 60_000).catch((e) => {
    throw new Error(`${e.message}\n${host.log()}`);
  });
  start(join(SDK, "node_modules", ".bin", "vite"), ["--config", join(HERE, "page", "vite.config.ts")], {
    cwd: join(HERE, "page"),
    env,
  });
  await until(async () => (await fetch(PAGE)).ok, "the page", 60_000);
}

/** igni server in miniature (`policy.py`), for a VM of this kind. */
async function standIn(core, kind) {
  const child = start("uv", ["run", "--quiet", "--project", core, "python", join(HERE, "policy.py"), kind], { cwd: core });
  await until(() => child.log().includes("\n"), "the stand-in igni server", 60_000).catch((e) => {
    throw new Error(`${e.message}\n${child.log()}`);
  });
  return JSON.parse(child.log().split("\n")[0]);
}

/** End the stack and wait for it, so another can take its ports; the scratch project goes too. */
export async function stop() {
  const ended = children.splice(0).reverse().map((child) => {
    if (child.exitCode !== null || child.signalCode !== null) return null;
    const exit = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    return exit;
  });
  await Promise.race([Promise.all(ended), new Promise((r) => setTimeout(r, 10_000))]);
  if (process.env.E2E_KEEP !== "1" && process.env.E2E_REUSE !== "1" && project) rmSync(dirname(project), { recursive: true, force: true });
}

/** Write the results, print the count and exit: 1 when a scenario failed. */
export function finish(name = "results") {
  writeFileSync(join(SHOTS, `${name}.json`), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n${results.length - failed} of ${results.length} passed${failed ? `, ${failed} failed` : ""}`);
  process.exit(failed ? 1 : 0);
}

const open = [];

export async function scenario(name, run) {
  const started = Date.now();
  try {
    const note = await run();
    results.push({ name, status: note === "SKIP" ? "SKIP" : "PASS", why: "" });
  } catch (error) {
    results.push({ name, status: "FAIL", why: String(error?.message ?? error).split("\n")[0] });
    const slug = name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40);
    for (const [i, page] of open.entries()) await page.screenshot({ path: join(SHOTS, `fail-${slug}-${i}.png`) }).catch(() => {});
  }
  const r = results.at(-1);
  console.log(`${r.status.padEnd(4)} ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)${r.why ? ` — ${r.why}` : ""}`);
}

export function file(path) {
  return join(project, path);
}

export async function hostCall(page, path, body) {
  const id = await page.evaluate(() => window.e2ePage);
  const res = await fetch(`${HOST}${path}?page=${id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = await res.json();
  if (!res.ok) throw new Error(answer.error);
  return answer;
}

export async function openPage(browser, view, size = { width: 1180, height: 820 }, { theme = "light", ...contextOptions } = {}) {
  const context = await browser.newContext({
    viewport: size,
    ...contextOptions,
    ...(VIDEO ? { recordVideo: { dir: VIDEO, size } } : {}),
  });
  if (VIDEO) {
    // A cursor the recording can show: a dot that follows the mouse and grows on a click.
    await context.addInitScript(() => {
      addEventListener("DOMContentLoaded", () => {
        const dot = document.createElement("div");
        dot.style.cssText =
          "position:fixed;z-index:2147483647;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:rgba(238,97,56,.85);pointer-events:none;transition:transform .12s;left:-40px;top:-40px";
        document.body.appendChild(dot);
        addEventListener("mousemove", (e) => {
          dot.style.left = `${e.clientX}px`;
          dot.style.top = `${e.clientY}px`;
        }, true);
        addEventListener("mousedown", () => (dot.style.transform = "scale(1.8)"), true);
        addEventListener("mouseup", () => (dot.style.transform = ""), true);
      });
    });
  }
  const page = await context.newPage();
  page.errors = [];
  open.push(page);
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(`${PAGE}/?view=${view}&theme=${theme}`);
  await page.getByLabel("Message").or(page.locator(".igni-screen")).first().waitFor({ timeout: 20_000 });
  return page;
}

/** Type a prompt once the run before it has ended (Send shows again, no approval waits). */
export async function say(page, text) {
  await until(
    async () =>
      (await page.getByRole("button", { name: "Stop", exact: true }).count()) === 0 &&
      (await page.getByRole("button", { name: "Allow once", exact: true }).count()) === 0,
    "the previous run's end",
    40_000,
  );
  const box = page.getByLabel("Message");
  await box.fill(text);
  await box.press("Enter");
}

export async function shot(page, name) {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

export const count = async (page, text) => (await page.locator("body").innerText()).split(text).length - 1;

