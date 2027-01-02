/**
 * Gives `element` the keyboard where it is, scrolling nothing to it. A terminal's input sits at the row it was last placed
 * on, which output streaming past leaves far up the history: a bare focus scrolled the terminal up to it (#3618).
 */
export function focusInPlace(element: HTMLElement | null): void {
  element?.focus({ preventScroll: true });
}
