/** Fragment targets for keyboard navigation. The visible sidebar or its reveal button owns the sidebar ID. */
export const TERMINAL_TARGET = "terminal";
export const SIDEBAR_TARGET = "sidebar";

/** The input of the focused pane's terminal; null while its view loads. */
export const focusedInput = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-focused="true"] [data-terminal] textarea');

/** The input of the focused pane's terminal, else any shown terminal's. */
export const terminalInput = (): HTMLElement | null =>
  focusedInput() ?? document.querySelector<HTMLElement>("[data-terminal] textarea");

/**
 * The Workspace sidebar that takes input: the medium tier's drawer while it covers the rail (which is inert under it),
 * else the one sidebar on the page (#2875).
 */
export function sidebarElement(): HTMLElement | null {
  const sidebars = [...document.querySelectorAll<HTMLElement>('aside[aria-label="Workspace"]')];
  return sidebars.find((aside) => aside.closest("[inert]") === null) ?? sidebars[0] ?? null;
}

/** The sidebar list's Tab stop: the selected row, else the first list's stop, else the first control. */
export function sidebarStop(): HTMLElement | null {
  const aside = sidebarElement();
  return (
    aside?.querySelector<HTMLElement>('[data-roving-lists] button[aria-current="true"]') ??
    aside?.querySelector<HTMLElement>('[data-roving-lists] button[tabindex="0"]') ??
    aside?.querySelector<HTMLElement>("button, a[href]") ??
    null
  );
}
