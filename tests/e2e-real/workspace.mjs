// The terminal and the files, driven in Chromium against a real igni that runs as
// it does in a cloud VM: the igni server it polls signs what the VM's profile opens.
//
// Three stacks, one after another: a person's VM, an app's VM, and igni on a
// person's own machine behind a host that said yes to nothing. Same output and
// exit code as run.mjs.
//
//   IGNI_CORE_DIR=~/code/igni-core node workspace.mjs

import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";

import { chromium } from "playwright";

import { fill } from "./fixtures.mjs";
import { file, finish, hostCall, openPage, scenario, shot, sign, stack, stop, until } from "./harness.mjs";

const OPEN = { workspace: { terminal: true, files: true }, allow_terminal: null, down: false, grouped: true };
const WIDE = { width: 1280, height: 820 };

const terminal = (page) => page.getByRole("region", { name: "Terminal" });
const files = (page) => page.getByRole("region", { name: "Files" });
/** What the terminal in front shows. */
const screen = (page) => terminal(page).locator(".xterm-rows:visible").innerText();
const shows = (page, text, what = text) => until(async () => (await screen(page)).replace(/ /g, " ").includes(text), `the terminal to show ${what}`);
const rpc = (page, method, args = {}) => hostCall(page, "/rpc", { method, args });
const terminals = async (page) => (await rpc(page, "terminal_list")).ok.terminals;

function expect(value, wanted, what) {
  const [a, b] = [JSON.stringify(value), JSON.stringify(wanted)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}

/** Run a line in the terminal in front. */
async function run(page, line) {
  await terminal(page).locator(".xterm:visible").click();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

/** Wait until igni itself says so: the policy it polls has arrived. */
const effective = (page, terminal, files) =>
  until(async () => {
    const { ok } = await rpc(page, "get_workspace_access");
    return ok.terminal === terminal && ok.files === files;
  }, `igni to say terminal ${terminal}, files ${files}`);

const notAvailable = (region) => region.getByText("Not available here", { exact: true }).waitFor({ timeout: 10_000 });

/** Every call that needs the terminal, past the relay's own refusals: igni must refuse each. */
async function terminalRefused(page) {
  const touched = file("never.txt");
  for (const [method, args] of [
    ["terminal_open", { cols: 80, rows: 24 }],
    ["run_shell", { command: `touch ${touched}` }],
  ]) {
    const answer = await rpc(page, method, args);
    expect(answer, { refused: `${method}: the terminal is not available here`, code: "forbidden" }, method);
  }
  if (existsSync(touched)) throw new Error("the refused command ran");
  expect(await terminals(page), [], "terminals left");
}

async function filesRefused(page) {
  for (const [method, args] of [
    ["read_file", { path: "README.md" }],
    ["read_file_bytes", { path: "README.md" }],
    ["search_code", { query: "register" }],
  ]) {
    const answer = await rpc(page, method, args);
    expect(answer, { refused: `${method}: files are not available here`, code: "forbidden" }, method);
  }
}

async function terminalWorks(browser) {
  const page = await openPage(browser, "terminal", WIDE);

  await scenario("terminal: a shell opens in the project and runs a command", async () => {
    await shows(page, "project", "the prompt");
    await run(page, "echo $((40+2))-answer; pwd");
    await shows(page, "42-answer");
    await shows(page, "/project");
    await shot(page, "20-terminal");
  });

  await scenario("terminal: the shell knows the window's size, and a new one", async () => {
    const size = async (tag) => {
      await run(page, `echo ${tag}=$(stty size | tr ' ' x)`);
      return until(async () => (await screen(page)).match(new RegExp(`${tag}=(\\d+)x(\\d+)`))?.slice(1).map(Number), "the size");
    };
    const before = await size("wide");
    await page.setViewportSize({ width: 760, height: 520 });
    await page.waitForTimeout(600);
    const after = await size("small");
    if (!(after[0] < before[0] && after[1] < before[1])) throw new Error(`${before} became ${after}`);
    await page.setViewportSize(WIDE);
    await page.waitForTimeout(400);
  });

  await scenario("terminal: Ctrl+C ends a program, and a full-screen one draws", async () => {
    await run(page, "sleep 300");
    await page.waitForTimeout(400);
    await page.keyboard.press("Control+c");
    await run(page, "echo back-$((1+1))");
    await shows(page, "back-2");
    await run(page, "vi README.md");
    await shows(page, "Vendor risk review", "vi");
    await page.keyboard.type(":q!");
    await page.keyboard.press("Enter");
    await run(page, "echo left-$((2+1))");
    await shows(page, "left-3");
  });

  await scenario("terminal: tabs keep their own shells; one closes, the other stays", async () => {
    await run(page, "clear; NAME=first");
    await terminal(page).getByRole("button", { name: "New terminal" }).click();
    await until(async () => (await terminals(page)).length === 2, "two shells");
    await run(page, 'echo "second-[$NAME]"');
    await shows(page, "second-[]");
    await terminal(page).getByRole("tab").first().click();
    await run(page, 'echo "first-[$NAME]"');
    await shows(page, "first-[first]");
    await shot(page, "21-terminal-tabs");
    await terminal(page).getByRole("button", { name: /^Close/ }).last().click();
    await until(async () => (await terminals(page)).length === 1, "one shell");
    await shows(page, "first-[first]");
  });

  await scenario("terminal: a dropped connection comes back to the same shell, with what it wrote meanwhile", async () => {
    await run(page, "clear; KEEP=kept; (sleep 1.5; echo mean$((3+4))while) &");
    await page.waitForTimeout(300);
    await hostCall(page, "/drop", {});
    await shows(page, "mean7while");
    await run(page, "echo still-$KEEP");
    await shows(page, "still-kept");
    expect((await terminals(page)).length, 1, "shells after the drop");
  });

  await scenario("terminal: an ended shell says so, and Enter starts a new one", async () => {
    await run(page, "exit 3");
    await shows(page, "process exited with code 3");
    await page.keyboard.press("Enter");
    await until(async () => (await terminals(page)).filter((t) => t.running !== false).length === 1, "a new shell");
    await run(page, "echo again-$((6+6))");
    await shows(page, "again-12");
  });

  await scenario("terminal: Escape, then Tab, leaves it by keyboard", async () => {
    await terminal(page).locator(".xterm:visible").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => Boolean(document.activeElement?.closest(".xterm")));
    if (inside) throw new Error("the focus stayed in the terminal");
    // zsh waits for the rest of an Escape sequence.
    await terminal(page).locator(".xterm:visible").click();
    await page.keyboard.press("Control+c");
  });
  return page;
}

async function filesWork(browser) {
  const page = await openPage(browser, "files", WIDE);
  const area = files(page);
  const openFile = async (query, name) => {
    await area.getByRole("searchbox").fill(query);
    await area.getByRole("button", { name }).first().click();
  };

  await scenario("files: markdown is rendered; its links open the project's files and its headings", async () => {
    await area.getByRole("button", { name: "README.md" }).click();
    await area.getByRole("heading", { name: "Vendor risk review" }).waitFor();
    await area.getByRole("cell", { name: "Northwind Hosting" }).waitFor();
    await shot(page, "22-files-markdown");
    await area.getByText("the open findings").click();
    await until(() => area.getByRole("heading", { name: "Open findings" }).evaluate((h) => {
      const box = h.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }), "the heading in view");
    await area.getByText("access policy").click();
    await area.getByRole("heading", { name: "Access control" }).waitFor();
    expect(await area.getByRole("tab").count(), 2, "tabs");
  });

  await scenario("files: a tab remembers where it was scrolled", async () => {
    await area.getByRole("tab", { name: "README.md" }).click();
    await until(() => area.locator(".igni-files-md").evaluate((e) => e.scrollTop > 100), "the old place");
  });

  await scenario("files: code is highlighted with line numbers", async () => {
    await openFile("score", /score\.py/);
    await area.locator(".hljs-keyword").first().waitFor();
    expect(await area.locator(".igni-files-line-no").first().innerText(), "1", "the first line number");
    await shot(page, "23-files-code");
  });

  await scenario("files: an image zooms", async () => {
    await openFile("findings", /findings\.png/);
    const image = area.locator(".igni-files-zoom-image");
    await image.waitFor();
    await page.waitForTimeout(400);
    const before = (await image.boundingBox()).width;
    await area.getByRole("button", { name: "Zoom in" }).click();
    await until(async () => (await image.boundingBox()).width > before * 1.05, "a larger image");
    await shot(page, "24-files-image");
  });

  await scenario("files: a PDF shows, or its card where the browser shows none; an odd file gets the card", async () => {
    await openFile("findings", /findings\.pdf/);
    const viewer = await page.evaluate(() => navigator.pdfViewerEnabled);
    await (viewer ? area.locator(".igni-files-pdf") : area.getByRole("button", { name: "Download" }).last()).waitFor();
    await openFile("evidence", /evidence\.bin/);
    await area.getByText("No preview for this kind of file.").waitFor();
  });

  await scenario("files: a download is the file, byte for byte", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), area.getByRole("button", { name: "Download" }).first().click()]);
    expect(download.suggestedFilename(), "evidence.bin", "the name");
    if (!readFileSync(await download.path()).equals(readFileSync(file("reports/evidence.bin")))) throw new Error("other bytes");
  });

  await scenario("files: one that comes or goes on disk does so in the list by itself", async () => {
    await area.getByRole("searchbox").fill("arrives");
    writeFileSync(file("arrives-later.txt"), "here\n");
    const row = area.getByRole("button", { name: /arrives-later\.txt/ });
    await row.waitFor({ timeout: 15_000 });
    rmSync(file("arrives-later.txt"));
    await row.waitFor({ state: "detached", timeout: 15_000 });
  });

  await scenario("files: Refresh reads the open file again", async () => {
    writeFileSync(file("notes.txt"), "first words\n");
    await openFile("notes", /notes\.txt/);
    await area.getByText("first words").waitFor();
    writeFileSync(file("notes.txt"), "second words\n");
    await area.getByRole("button", { name: "Refresh" }).click();
    await area.getByText("second words").waitFor();
  });

  await scenario("files: an upload is stored by igni", async () => {
    await page.locator('input[type="file"]').setInputFiles({ name: "contract.txt", mimeType: "text/plain", buffer: Buffer.from("signed\n") });
    await area.getByText(/Uploaded contract/).waitFor();
  });

  await scenario("files: igni's credentials are out of reach, by path or by a link the person's own shell made", async () => {
    symlinkSync(file("../home/.igni/credentials.json"), file("innocent.json"));
    for (const path of ["../home/.igni/credentials.json", file("../home/.igni/credentials.json"), "innocent.json", "/etc/passwd"]) {
      for (const method of ["read_file", "read_file_bytes"]) {
        const { ok } = await rpc(page, method, { path });
        if (!ok.error.startsWith("Refused") || ok.contents || ok.data) throw new Error(`${method} read ${path}`);
      }
    }
    for (const path of ["../home/.igni/credentials.json", "/etc/passwd", "~/.igni/credentials.json"]) {
      const refused = await hostCall(page, "/command", { type: "read_file", path }).catch((e) => e.message);
      expect(refused, "Only the project's files can be opened here.", `the relay on ${path}`);
    }
    rmSync(file("innocent.json"));
  });
  return page;
}

/** What an admin changes in the portal reaches a page that is open. */
async function followsTheProfile(term, area, browser) {
  await scenario("profile: the terminal switched off closes the open shell, and igni refuses a direct call", async () => {
    await run(term, "echo $$ > shell.pid; sleep 600");
    const pid = Number(await until(() => readFileSync(file("shell.pid"), "utf8").trim(), "the shell's pid"));
    await sign({ workspace: { terminal: false, files: true } });
    await notAvailable(terminal(term));
    await shot(term, "25-terminal-off");
    await until(() => {
      try {
        return !process.kill(pid, 0);
      } catch {
        return true;
      }
    }, "the shell to end");
    await terminalRefused(term);
    expect((await rpc(term, "read_file", { path: "README.md" })).refused, undefined, "files stay open");
  });

  await scenario("profile: switched on again, the terminal opens without a reload", async () => {
    await sign(OPEN);
    await effective(term, true, true);
    await until(async () => (await terminal(term).getByText("Not available here").count()) === 0, "the notice to go");
    if ((await terminals(term)).length === 0) await terminal(term).getByRole("button", { name: "New terminal" }).first().click();
    await run(term, "echo on-$((7+7))");
    await shows(term, "on-14");
  });

  await scenario("profile: the files switched off close the viewer, and igni refuses a direct call", async () => {
    await sign({ workspace: { terminal: true, files: false } });
    await notAvailable(files(area));
    if (await files(area).getByText("second words").count()) throw new Error("the open file stayed");
    await shot(area, "26-files-off");
    await filesRefused(area);
    await run(term, "echo files-off-$((8+8))");
    await shows(term, "files-off-16");
  });

  await scenario("profile: switched on again, the files come back without a reload", async () => {
    await sign(OPEN);
    await files(area).getByRole("searchbox").waitFor({ timeout: 10_000 });
  });

  await scenario("profile: a group's allow_terminal: false wins over a profile with the terminal on", async () => {
    await sign({ allow_terminal: false });
    await notAvailable(terminal(term));
    await terminalRefused(term);
    await sign(OPEN);
    await effective(term, true, true);
  });

  await scenario("profile: igni server unreachable keeps what it said last", async () => {
    await sign({ workspace: { terminal: false, files: true } });
    await effective(term, false, true);
    await sign({ down: true, workspace: { terminal: true, files: true } });
    await term.waitForTimeout(3000);
    await terminalRefused(term);
    await sign(OPEN);
    await effective(term, true, true);
  });

  await scenario("profile: a person in no group follows the signed values too", async () => {
    await sign({ grouped: false, workspace: { terminal: false, files: false } });
    await effective(term, false, false);
    await notAvailable(terminal(term));
    await terminalRefused(term);
    await filesRefused(term);
    await sign(OPEN);
    await effective(term, true, true);
  });

  await scenario("profile: an older igni server that signs neither leaves a person with both", async () => {
    await sign({ workspace: { terminal: false, files: false } });
    await effective(term, false, false);
    await sign({ workspace: null });
    await effective(term, true, true);
    await sign(OPEN);
  });

  await scenario("beside the chat, and in the launcher's menu", async () => {
    const beside = await openPage(browser, "beside", { width: 1400, height: 860 });
    await shows(beside, "project", "the prompt");
    await files(beside).getByRole("button", { name: "README.md" }).click();
    await beside.getByRole("heading", { name: "Vendor risk review" }).waitFor();
    await run(beside, "touch from-the-shell.txt");
    await files(beside).getByRole("button", { name: "from-the-shell.txt" }).waitFor({ timeout: 15_000 });
    await shot(beside, "27-beside-the-chat");
    await beside.context().close();

    const widget = await openPage(browser, "launcher", { width: 1000, height: 760 });
    for (const view of ["Files", "Terminal"]) {
      await widget.getByRole("button", { name: /views/i }).first().click();
      await widget.getByRole("menuitemradio", { name: view }).click();
    }
    await shows(widget, "project", "the prompt");
    await run(widget, "echo widget-$((9+9))");
    await shows(widget, "widget-18");
    await shot(widget, "28-in-the-widget");
    await widget.context().close();
  });

  await scenario("another conversation has its own shells; the first keeps its own", async () => {
    const page = await openPage(browser, "beside", { width: 1400, height: 860 });
    await shows(page, "project", "the prompt");
    await run(page, "echo thread-$((10+10))");
    await shows(page, "thread-20");
    const [mine] = await terminals(page);
    await page.getByRole("button", { name: "Conversations" }).click();
    await page.getByRole("button", { name: /new/i }).first().click();
    await until(async () => !(await terminals(page)).some((t) => t.terminal_id === mine.terminal_id), "the other conversation");
    await until(async () => !(await screen(page).catch(() => "")).includes("thread-20"), "the first one's text to go");
    const attach = await rpc(page, "terminal_attach", { terminal_id: mine.terminal_id });
    expect(attach.code, "not_found", "the first conversation's shell from here");
    await page.context().close();
  });
}

async function appsVm(browser) {
  await sign({ workspace: { terminal: false, files: true } });
  const page = await openPage(browser, "beside", { width: 1400, height: 860 });

  await scenario("app: a profile without the terminal gives its users the files only", async () => {
    await effective(page, false, true);
    await notAvailable(terminal(page));
    await terminalRefused(page);
    await files(page).getByRole("button", { name: "README.md" }).click();
    await page.getByRole("heading", { name: "Vendor risk review" }).waitFor();
    await shot(page, "29-app-files-only");
  });

  await scenario("app: a profile of its own with the terminal on opens it, live", async () => {
    await sign({ workspace: { terminal: true, files: true } });
    await effective(page, true, true);
    await until(async () => (await terminal(page).getByText("Not available here").count()) === 0, "the notice to go");
    if ((await terminals(page)).length === 0) await terminal(page).getByRole("button", { name: "New terminal" }).first().click();
    await run(page, "echo app-$((11+11))");
    await shows(page, "app-22");
  });

  await scenario("app: an older igni server that signs neither never opens a terminal", async () => {
    await sign({ workspace: null });
    await effective(page, false, true);
    await notAvailable(terminal(page));
    await terminalRefused(page);
  });
  return page;
}

async function ownMachine(browser) {
  await scenario("outside a cloud VM a host that says nothing shows neither", async () => {
    const page = await openPage(browser, "beside", { width: 1400, height: 860 });
    await notAvailable(terminal(page));
    await notAvailable(files(page));
    expect(await terminals(page), [], "terminals");
    if (page.errors.length) throw new Error(page.errors.join("; "));
    await page.context().close();
  });
}

async function noErrors(name, ...pages) {
  await scenario(`no page errors (${name})`, async () => {
    const errors = pages.flatMap((page) => page.errors);
    if (errors.length) throw new Error(errors.join("; "));
  });
  for (const page of pages) await page.context().close();
}

async function main() {
  const browser = await chromium.launch({ slowMo: Number(process.env.E2E_SLOWMO ?? 0) });
  try {
    await stack({ vm: "person" });
    await fill(file(""), browser);
    const term = await terminalWorks(browser);
    const area = await filesWork(browser);
    await followsTheProfile(term, area, browser);
    await noErrors("a person's VM", term, area);
    await stop();

    await stack({ vm: "app" });
    await fill(file(""), browser);
    await noErrors("an app's VM", await appsVm(browser));
    await stop();

    await stack({ opens: "" });
    await ownMachine(browser);
  } finally {
    await browser.close();
    await stop();
  }
  finish("workspace-results");
}

main().catch(async (error) => {
  console.error(error);
  await stop();
  process.exit(2);
});
