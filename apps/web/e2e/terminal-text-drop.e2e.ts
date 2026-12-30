import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

/** Puts text on the page that can be dragged, as from an editor beside the app; gives its id. */
async function draggable(page: Page, text: string): Promise<string> {
  await page.evaluate((value) => {
    document.querySelector("#drag-source")?.remove();
    const source = document.createElement("div");
    source.id = "drag-source";
    source.draggable = true;
    source.textContent = "drag me";
    source.style.cssText = "position:fixed;left:0;bottom:0;z-index:9999;padding:8px;background:#fff;color:#000";
    source.addEventListener("dragstart", (event) => event.dataTransfer?.setData("text/plain", value));
    document.body.append(source);
  }, text);
  return "#drag-source";
}

test("text dragged onto the terminal is typed into it, and several lines ask first as a paste does (#4486)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo ");
  await page.dragAndDrop(await draggable(page, "dropped-$((6*7))"), "[data-terminal]");
  await expect(terminal).toContainText("echo dropped-$((6*7))", { timeout: 15_000 });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("dropped-42", { timeout: 15_000 });

  // cat asks for no bracketed paste, so its lines would each run as they come.
  await page.keyboard.type("cat\r");
  // A line that brings its line break waits for the person's Enter; cat would print it once more.
  await page.dragAndDrop(await draggable(page, "one-line\n"), "[data-terminal]");
  await expect(terminal).toContainText("one-line", { timeout: 15_000 });
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("-typed-on\r");
  await expect(terminal).toContainText(/one-line-typed-on\s*one-line-typed-on/, { timeout: 15_000 });

  await page.dragAndDrop(await draggable(page, "line-one\nline-two"), "[data-terminal]");
  await expect(
    page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: "line-one" }),
  ).toBeVisible();
  await expect(terminal).not.toContainText("line-one");
});
