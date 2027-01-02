import { cn, MOTION, useSurfaceRef } from "@doriface/ui";
import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useEdgeSwipeBack } from "../transitions/edge-swipe-back.ts";
import { useLeaveMotion } from "../transitions/leave-motion.ts";
import { useOverlayTransition } from "../transitions/overlay.ts";
import { SettingsInDialog } from "./settings-presentation.ts";
import { useSettingsClose } from "./use-close-settings.ts";

/**
 * Whether Settings was left, rather than switched between sheet and dialog by a resize: only a Settings the person left
 * plays its leave (DESIGN.md 6, Leaving).
 */
function useSettingsLeft(): () => boolean {
  const router = useRouter();
  return () => router.state.location.pathname !== "/settings";
}

/**
 * Settings on a phone, or a screen too short for the dialog: a modal sheet over the whole screen, pushed in from the
 * trailing edge as any phone screen is, and slid off again as Back slides one (DESIGN.md 6, Settings).
 */
export function SettingsSheet({ children, arrived }: { readonly children: ReactNode; readonly arrived?: boolean }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const surface = useSurfaceRef("route-edge", sheet);
  useEdgeSwipeBack(sheet, useSettingsClose());
  useLeaveMotion(
    sheet,
    {
      tag: "settings",
      keyframes: [{ transform: "translateX(0)" }, { transform: "translateX(100%)" }],
      timing: () => MOTION.back,
    },
    useSettingsLeft(),
  );
  return (
    // No z-index: a menu or dialog Settings portals to the body paints in DOM order, and a layer above it would
    // cover the menu (the workspace behind is invisible, so this layer only has to paint over nothing). It is a modal
    // dialog named Settings, as the wide screen's is: the workspace under it is hidden from assistive tech, so the
    // sheet is the page's one landmark (#1378).
    <dialog
      open
      ref={surface}
      data-arrived={arrived || undefined}
      aria-modal="true"
      aria-label="Settings"
      data-settings-sheet
      className="motion-arrive fixed inset-0 m-0 h-full w-full border-0 bg-background p-0 text-inherit motion-push"
    >
      {children}
    </dialog>
  );
}

/**
 * Settings over the workspace on a wide screen: the terminals stay in view behind a dimmed backdrop and keep drawing
 * what their programs print, so a change to the theme, density or text size shows on them as it is made. A click on the
 * backdrop closes it, as Escape does. Focus moves into the dialog when it opens.
 */
export function SettingsDialog({ children, arrived }: { readonly children: ReactNode; readonly arrived?: boolean }) {
  const close = useSettingsClose();
  const { panel, surface, scrim } = useOverlayTransition<HTMLDialogElement>("settings", useSettingsLeft());
  useLayoutEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
  }, [panel]);
  return (
    <SettingsInDialog value>
      {/* The modal level of the ui kit's own dialogs (z-50), so nothing in the workspace paints over it. */}
      <div
        ref={scrim}
        data-arrived={arrived || undefined}
        aria-hidden
        className="motion-arrive fixed inset-0 z-50 bg-black/40 [--arrive-from:none]"
        onClick={close}
      />
      {/* The window's own titlebar band over the backdrop: it moves the desktop window and starts past its buttons even
          while the workspace behind has drawn no titlebar of its own yet (Settings opened as the first screen). Outside
          the desktop app it is still backdrop: a click on it closes Settings. */}
      <div
        aria-hidden
        data-titlebar
        className="fixed inset-x-0 top-0 z-50 h-11 pl-(--titlebar-inset-start,0px)"
        onClick={close}
      />
      <dialog
        open
        ref={surface}
        data-arrived={arrived || undefined}
        aria-modal="true"
        aria-label="Settings"
        data-settings-dialog
        className={cn(
          // no-drag: in the desktop app a titlebar row under the panel would otherwise take its clicks to move the
          // window, since overlapping drag regions resolve in DOM order whatever paints on top.
          "z-50 [-webkit-app-region:no-drag]",
          // Centred, and as tall as the screen allows up to 72rem, so an iPad in portrait is filled rather than left half
          // empty under a short panel (#3001).
          "fixed inset-0 m-auto h-[min(88vh,72rem)] w-[min(calc(100vw-3rem),64rem)] overflow-hidden border-0 p-0 text-inherit",
          "rounded-xl border border-border bg-background shadow-overlay outline-none",
          // Arrival as an overlay's (DESIGN.md 6): from 0.97 and transparent, over --duration-standard on --ease-out.
          "motion-arrive",
        )}
      >
        {children}
      </dialog>
    </SettingsInDialog>
  );
}
