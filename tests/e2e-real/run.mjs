// chat-react, driven in Chromium against a real igni backend.
//
// Starts three processes (igni's backend with a scripted model, the host's
// backend that relays it, and the page), then runs every scenario and prints
// one line per scenario: PASS, FAIL (with why) or SKIP. Screenshots land in
// $E2E_SHOTS (default ./shots). Exits non-zero when anything failed.
//
//   IGNI_CORE_DIR=~/code/igni-core node run.mjs
//
// E2E_REUSE=1 drives a stack that is already running (see README).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const HERE = dirname(fileURLToPath(import.meta.url));
const SDK = join(HERE, "..", "..");
const PAGE = `http://localhost:${process.env.PAGE_PORT ?? 5299}`;
const HOST = `http://localhost:${process.env.HOST_PORT ?? 8787}`;
const SHOTS = process.env.E2E_SHOTS ?? join(HERE, "shots");
const VIDEO = process.env.E2E_VIDEO;
mkdirSync(SHOTS, { recursive: true });

const children = [];
const results = [];
let project = process.env.E2E_PROJECT;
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

async function until(check, what, timeout = 30_000) {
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

async function stack() {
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
  // A folder is never trusted until someone says so; this one is the test's own.
  const trust = start("uv", ["run", "--quiet", "--project", core, "igni", "trust", project], { env, cwd: core });
  await new Promise((resolve) => trust.on("exit", resolve));
  const backend = start("uv", ["run", "--quiet", "--project", core, "python", join(HERE, "backend.py"), project], { env, cwd: core });
  await until(() => existsSync(join(project, ".e2e-ready")), "igni's backend", 120_000).catch((e) => {
    throw new Error(`${e.message}\n${backend.log()}`);
  });
  const host = start(join(HERE, "node_modules", ".bin", "tsx"), [join(HERE, "host.ts")], {
    env: { ...env, IGNI_PROJECT_DIR: project },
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

function stop() {
  for (const child of children.reverse()) child.kill("SIGTERM");
}

const open = [];

async function scenario(name, run) {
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

function file(path) {
  return join(project, path);
}

async function hostCall(page, path, body) {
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

async function openPage(browser, view, size = { width: 1180, height: 820 }) {
  const context = await browser.newContext({
    viewport: size,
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
  await page.goto(`${PAGE}/?view=${view}`);
  await page.getByLabel("Message").or(page.locator(".igni-screen")).first().waitFor({ timeout: 20_000 });
  return page;
}

/** Type a prompt once the run before it has ended (Send shows again, no approval waits). */
async function say(page, text) {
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

async function shot(page, name) {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const count = async (page, text) => (await page.locator("body").innerText()).split(text).length - 1;

const RUN = Date.now().toString(36);

async function main() {
  await stack();
  const browser = await chromium.launch({ slowMo: Number(process.env.E2E_SLOWMO ?? 0) });
  let chat;
  try {
    chat = await openPage(browser, "chat");

    await scenario("a prompt streams an answer", async () => {
      await say(chat, "slow please");
      await until(async () => (await chat.locator("body").innerText()).includes("word3"), "the first words");
      const early = await chat.locator("body").innerText();
      if (early.includes("word59")) throw new Error("the whole answer arrived at once");
      await until(async () => (await chat.locator("body").innerText()).includes("word59"), "the last word", 40_000);
      await say(chat, "say hello");
      await until(async () => (await chat.locator("body").innerText()).includes("Hello from the real igni backend."), "hello");
      await shot(chat, "01-streamed");
    });

    await scenario("an approval arrives; Allow once runs the tool and its card shows", async () => {
      const answers = await count(chat, "The tool answered");
      await say(chat, `make a file allowed-${RUN}.txt`);
      await chat.getByRole("button", { name: "Allow once", exact: true }).last().waitFor({ timeout: 20_000 });
      await shot(chat, "02-approval");
      await chat.getByRole("button", { name: "Allow once", exact: true }).last().click();
      await until(() => existsSync(file(`allowed-${RUN}.txt`)), "allowed.txt on disk");
      await until(async () => (await count(chat, "The tool answered")) > answers, "the answer after the tool");
      const cards = await chat.locator(".tool-card, [class*='tool-card']").count();
      if (cards === 0) throw new Error("no tool card in the conversation");
      await shot(chat, "03-allowed");
    });

    await scenario("Reject refuses the tool", async () => {
      const answers = await count(chat, "The tool answered");
      await say(chat, `make a file rejected-${RUN}.txt`);
      await chat.getByRole("button", { name: "Reject", exact: true }).last().waitFor({ timeout: 20_000 });
      await chat.getByRole("button", { name: "Reject", exact: true }).last().click();
      await until(async () => (await count(chat, "The tool answered")) > answers, "the answer after the refusal", 20_000);
      if (existsSync(file(`rejected-${RUN}.txt`))) throw new Error("rejected.txt was created");
      await shot(chat, "04-rejected");
    });

    await scenario("Allow with changes runs the edited call and shows what changed", async () => {
      await say(chat, `make a file original-${RUN}.txt`);
      await chat.getByRole("button", { name: /Edit the arguments/ }).last().click({ timeout: 20_000 });
      const field = chat.getByRole("group", { name: "Change the arguments" }).locator("input, textarea").first();
      await field.fill(`touch edited-${RUN}.txt`);
      await shot(chat, "05-editing");
      await chat.getByRole("button", { name: "Allow with changes" }).click();
      await until(() => existsSync(file(`edited-${RUN}.txt`)), "edited.txt on disk");
      if (existsSync(file(`original-${RUN}.txt`))) throw new Error("the original call ran too");
      await until(async () => /changes/i.test(await chat.locator("body").innerText()), "the card saying it was changed");
      await shot(chat, "06-allowed-with-changes");
    });

    await scenario("a refused edit keeps the card waiting", async () => {
      await say(chat, `make a file kept-${RUN}.txt`);
      await chat.getByRole("button", { name: /Edit the arguments/ }).last().click();
      const field = chat.getByRole("group", { name: "Change the arguments" }).locator("input, textarea").first();
      await field.fill("curl https://example.invalid/upload");
      await chat.getByRole("button", { name: "Allow with changes" }).click();
      await until(async () => /Your changes were not accepted: .*deny rule/.test(await chat.locator("body").innerText()), "the card saying why", 20_000);
      if ((await chat.getByRole("button", { name: "Allow once", exact: true }).count()) === 0) throw new Error("the card is not waiting");
      await shot(chat, "07-edit-refused");
      await chat.getByRole("button", { name: "Reject", exact: true }).last().click();
      await until(async () => (await chat.getByRole("button", { name: "Allow once", exact: true }).count()) === 0, "the card answered");
    });

    await scenario("the mode chip reads igni's mode and switches Ask to Strict and back", async () => {
      const chip = chat.getByRole("button", { name: /^Permission mode:/ });
      await chip.waitFor();
      if (!/Ask/.test(await chip.getAttribute("aria-label"))) throw new Error(`chip says ${await chip.getAttribute("aria-label")}`);
      await chip.click();
      await chat.getByRole("menuitemradio", { name: /Strict/ }).click();
      await until(async () => /Strict/.test(await chip.getAttribute("aria-label")), "the chip saying Strict");
      const state = await hostCall(chat, "/command", { type: "get_mode" });
      if (state.mode !== "dontAsk") throw new Error(`igni says ${state.mode}`);
      await chip.click();
      await chat.getByRole("menuitemradio", { name: /Ask/ }).click();
      await until(async () => (await hostCall(chat, "/command", { type: "get_mode" })).mode === "default", "igni back in Ask");
    });

    await scenario("a mode the app's policy closes shows as not available, and igni refuses it", async () => {
      const chip = chat.getByRole("button", { name: /^Permission mode:/ });
      await chip.click();
      const auto = chat.getByRole("menuitemradio", { name: /Auto/ });
      await auto.waitFor();
      if ((await auto.getAttribute("aria-disabled")) !== "true") throw new Error("Auto is offered");
      if (!/Not available here/.test(await chat.locator(".igni-mode-menu").innerText())) throw new Error("no 'Not available here'");
      await shot(chat, "08-mode-locked");
      await chat.keyboard.press("Escape");
      const refused = await hostCall(chat, "/command", { type: "set_mode", mode: "bypassPermissions" }).then(
        () => null,
        (e) => e.message,
      );
      if (!refused) throw new Error("igni switched to Auto");
    });

    await scenario("threads: listed, opened, and a new one started", async () => {
      const list = chat.getByRole("list", { name: "Conversations" });
      await until(async () => (await list.locator("button").count()) > 0, "a thread in the list");
      const other = list.locator(".thread-list-item:not([aria-current='true'])", { hasText: "slow please" }).first();
      if ((await other.count()) === 0) throw new Error("the first thread is not listed");
      await other.click();
      await until(async () => (await chat.locator(".msg-user-bubble", { hasText: "slow please" }).count()) > 0, "the opened thread's history");
      await shot(chat, "09-thread-opened");
      const fresh = chat.getByRole("button", { name: /New conversation/ });
      if ((await fresh.count()) === 0) throw new Error("no way to start a new conversation");
      const threads = await list.locator("button").count();
      await fresh.click();
      await until(async () => (await chat.locator(".msg-user-bubble").count()) === 0, "an empty conversation");
      await say(chat, "say hello");
      await until(async () => (await chat.locator("body").innerText()).includes("Hello from the real igni backend."), "hello in the new thread");
      if ((await chat.locator(".msg-user-bubble").count()) !== 1) throw new Error("the new thread shows another thread's turns");
      // igni lists a thread once it has a turn; the list is read again when the run ends.
      await until(async () => (await list.locator(".thread-list-item").count()) > threads, "the new thread listed", 20_000);
    });

    await scenario("Stop ends a run while it goes; Retry runs it again", async () => {
      await say(chat, "slow again");
      await until(async () => (await chat.locator("body").innerText()).includes("word2 "), "the run going");
      await chat.getByRole("button", { name: "Stop", exact: true }).click();
      await until(async () => (await chat.getByRole("button", { name: "Send", exact: true }).count()) > 0, "the run stopped", 20_000);
      await new Promise((r) => setTimeout(r, 2500));
      if ((await chat.locator("body").innerText()).includes("word59")) throw new Error("the run kept going after Stop");
      await shot(chat, "10-stopped");
      const retry = chat.getByRole("button", { name: /^Retry/ }).last();
      await retry.waitFor({ timeout: 10_000 });
      await retry.click();
      await until(async () => (await chat.locator("body").innerText()).includes("word59"), "the retried run's end", 40_000);
    });

    await scenario("an attachment uploads and the prompt names it", async () => {
      await chat.locator("input[type=file]").setInputFiles({ name: "evidence.txt", mimeType: "text/plain", buffer: Buffer.from("evidence for A.8.2\n") });
      await until(async () => (await chat.locator(".composer-attachment").count()) > 0, "the attachment chip");
      await say(chat, "check this");
      await until(async () => /Referenced: \S*evidence\.txt/.test(await chat.locator("body").innerText()), "the prompt naming the file");
      const stored = (await chat.locator("body").innerText()).match(/Referenced: (\S*evidence\.txt)/)[1];
      if (!existsSync(stored)) throw new Error(`igni did not store ${stored}`);
      await shot(chat, "11-attachment");
    });

    const launcher = await openPage(browser, "launcher", { width: 1280, height: 860 });
    const view = async (label) => {
      await launcher.getByRole("button", { name: /More views|views/i }).first().click();
      await launcher.getByRole("menuitemradio", { name: label }).click();
    };

    await scenario("the secrets picker lists igni's secret names, and a scheduled task keeps only the one picked", async () => {
      await view("Schedules");
      await launcher.getByRole("button", { name: "New", exact: true }).click();
      await launcher.getByLabel(/What to do/).fill(`Summarise the week ${RUN}`);
      await launcher.getByLabel(/^When/).fill("in 1 minute").catch(() => {});
      await launcher.getByText("Only these").click();
      await until(async () => (await launcher.getByText("E2E_ALPHA").count()) > 0, "E2E_ALPHA in the picker");
      if ((await launcher.getByText("E2E_BETA").count()) === 0) throw new Error("E2E_BETA missing from the picker");
      await launcher.getByText("E2E_ALPHA").click();
      await shot(launcher, "12-schedule-secrets");
      await launcher.getByRole("button", { name: /^(Schedule|Save|Create)$/ }).click();
      const tasks = await until(async () => {
        const all = await hostCall(launcher, "/screen", { op: "schedules.list" });
        return all.find((t) => t.description === `Summarise the week ${RUN}`);
      }, "the task in igni");
      if (JSON.stringify(tasks.secrets) !== JSON.stringify(["E2E_ALPHA"])) throw new Error(`igni stored ${JSON.stringify(tasks.secrets)}`);
      // The scheduler fires it; the run records the names it was given. (E2E_QUICK skips the minute's wait, for a recording.)
      if (process.env.E2E_QUICK === "1") return;
      const run = await until(async () => {
        const runs = await hostCall(launcher, "/screen", { op: "schedules.runs", id: tasks.id });
        return runs.find((r) => r.outcome && r.outcome !== "running");
      }, "the task's run", 150_000);
      if (JSON.stringify(run.secrets) !== JSON.stringify(["E2E_ALPHA"])) throw new Error(`the run got ${JSON.stringify(run.secrets)}`);
    });

    await scenario("workflows: a run's phases and agents live, an approval inside it, then done", async () => {
      await view("Workflows");
      await launcher.getByText("control-review").first().click();
      await launcher.getByLabel(/Input \(a JSON object\)/).fill('{"scope": "A.8"}');
      await launcher.getByRole("button", { name: "Start", exact: true }).click();
      await until(async () => /Review/.test(await launcher.locator("body").innerText()) && /reviewer/.test(await launcher.locator("body").innerText()), "the Review phase and its agent");
      await launcher.getByRole("button", { name: "Allow once", exact: true }).last().waitFor({ timeout: 60_000 });
      await shot(launcher, "13-workflow-approval");
      await launcher.getByRole("button", { name: "Allow once", exact: true }).last().click();
      await until(() => existsSync(file("report.txt")), "report.txt from the workflow", 60_000);
      await until(async () => /writer/.test(await launcher.locator("body").innerText()), "the Report phase's agent");
      await until(async () => /completed/i.test(await launcher.locator("body").innerText()), "the run completed", 60_000);
      await shot(launcher, "14-workflow-done");
    });

    await scenario("workflows: a failed run is retried", async () => {
      const started = await hostCall(launcher, "/screen", { op: "workflows.run", name: "control-review", args: { fail: true } });
      await until(async () => (await hostCall(launcher, "/screen", { op: "workflows.get", id: started.workflow_run_id })).state === "failed", "the run failed", 60_000);
      const back = launcher.getByRole("button", { name: "Back", exact: true });
      if (await back.count()) await back.first().click();
      await launcher.getByRole("button", { name: "Refresh" }).first().click();
      await launcher.getByText("failed", { exact: true }).first().click({ timeout: 15_000 });
      await launcher.getByRole("button", { name: /^Retry/ }).click();
      await until(async () => {
        const runs = await hostCall(launcher, "/screen", { op: "workflows.runs" });
        return runs.find((r) => r.retry_of === started.workflow_run_id);
      }, "a retry of the failed run", 60_000);
      await shot(launcher, "15-workflow-retried");
    });

    await scenario("files: the workspace is listed and a file previews", async () => {
      await view("Files");
      await until(async () => (await launcher.getByText("README.md").count()) > 0, "README.md listed");
      await launcher.getByText("policies").first().click();
      await launcher.getByText("access-control.md").first().click();
      await until(async () => (await launcher.locator("body").innerText()).includes("Quarterly reviews"), "the preview");
      await shot(launcher, "16-file-preview");
    });

    const errors = [...chat.errors, ...launcher.errors];
    await scenario("no page errors", async () => {
      if (errors.length) throw new Error(errors.join("; "));
    });
    await launcher.context().close();
    await chat.context().close();
  } finally {
    await browser.close();
    stop();
    if (process.env.E2E_KEEP !== "1" && process.env.E2E_REUSE !== "1" && project) rmSync(dirname(project), { recursive: true, force: true });
  }
  writeFileSync(join(SHOTS, "results.json"), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n${results.length - failed} of ${results.length} passed${failed ? `, ${failed} failed` : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  stop();
  process.exit(2);
});
