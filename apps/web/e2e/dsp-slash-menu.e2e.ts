import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// The composer's slash-command menu (2026-12-22 backlog: composer 슬래시 커맨드): sits above the composer in normal
// flow, highlights one item, and a click on another sends the same "pick" event a keyboard Enter would.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const DOCK_WITH_SLASH_MENU =
  '{"id":"dock","k":"col","c":[{"id":"dock/slashmenu","k":"slashMenu","p":{"index":0,"items":[{"name":"help","description":"show help"},{"name":"model","description":"pick a model"}]}},{"id":"dock/editor","k":"editor","p":{"role":"omo.composer","text":"/","cursor":1}}]}';

const SCRIPT = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_SLASH_MENU}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 300 ] && buf="\${buf:150}"; case "$buf" in *'"ev":"pick"'*'"id":"dock/slashmenu"'*'"index":1'*) echo pick-ok; buf=;; esac; done`,
];

async function start(page: Page): Promise<ReturnType<typeof openNewTerminal> extends Promise<infer T> ? T : never> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("slash-menu.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("the slash menu sits above the composer, highlights one item, and a click on another picks it", async ({
  page,
}) => {
  const terminal = await start(page);
  const surface = page.locator("[data-dsp-surface]");
  const menu = surface.getByRole("listbox", { name: "Slash commands" });
  await expect(menu).toBeVisible({ timeout: 20_000 });

  const help = menu.getByRole("option", { name: /help/ });
  const model = menu.getByRole("option", { name: /model/ });
  await expect(help).toHaveAttribute("aria-selected", "true");
  await expect(model).toHaveAttribute("aria-selected", "false");

  await model.click();
  await expect(terminal, "clicking the non-highlighted option sends its own index").toContainText("pick-ok", {
    timeout: 20_000,
  });
});
