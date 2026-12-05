/**
 * The design tokens an extension may rely on, and how they travel.
 *
 * An extension's page is a different origin, so it cannot read this
 * app's stylesheet — and the CSP on its own origin would block
 * fetching one. So the values are **pushed**, over the bridge, at
 * handshake and again whenever they change.
 *
 * Pushed rather than copied into the package on purpose. A static
 * copy is a second description of the theme, and a second description
 * drifts: `theme.css` defines these across forty-five blocks — a
 * ``:root``, a light override, and a ``prefers-color-scheme`` block
 * per feature. Anything duplicating that is wrong within a release.
 * This reads the live computed values instead, so an extension
 * follows dark mode, light mode, and whatever a group's policy pack
 * has branded, without knowing any of those exist.
 *
 * **This list is the floor.** A token named here is one an extension
 * may build against, and removing or repurposing one is a breaking
 * change under the compatibility policy. A token *not* named here is
 * ours to change freely — which is why the list is curated rather
 * than "every custom property in the stylesheet". Layout internals
 * like ``--rail-width`` and ``--crumb-row-h`` are deliberately absent:
 * they describe this app's chrome, and an extension that positioned
 * itself against them would break the first time we moved something.
 * The one layout token published, ``--inset-top``, is the opposite: not
 * where the chrome is, but how much room this frame has to leave for it,
 * which the host measures and sends.
 */

/**
 * Published tokens, by what they are for.
 *
 * Grouped because the groups are how an author reads them: pick a
 * surface, pick the text that goes on it, pick a tone for the
 * meaning. Names match the app's own so a reader moving between the
 * two is not translating.
 */
export const PUBLISHED_TOKENS = {
  /** Surfaces, back to front. */
  surface: ["--bg", "--bg-inset", "--bg-surface", "--bg-raised"],
  /** Text, in descending prominence. */
  text: ["--fg", "--fg-muted", "--fg-faint"],
  /** Lines between things. */
  line: ["--border", "--border-soft"],
  /** Meaning. ``*-text`` variants are the contrast-safe ones for type. */
  tone: [
    "--success",
    "--warning",
    "--danger",
    "--danger-text",
    "--accent-blue",
    "--accent-blue-text",
    "--accent-green-text",
    "--accent-orange-text",
    "--accent-red-text",
  ],
  /** The product's own colour. Use sparingly; it means igni. */
  brand: [
    "--igni-orange",
    "--igni-orange-hover",
    "--igni-red",
    "--igni-gradient",
  ],
  /** Shape. */
  form: [
    "--radius-sm",
    "--radius",
    "--radius-lg",
    "--radius-pill",
    "--radius-circle",
    "--font-ui",
    "--font-mono",
    "--shadow-pop",
  ],
  /**
   * The type scale. Nine steps, by role rather than by ratio.
   *
   * It replaced hardcoded sizes that included every half-step from
   * 9px to 15px — 11.5px, 12px and 12.5px were one size written
   * three ways. Build against the role, not the pixel.
   */
  type: [
    "--text-2xs",
    "--text-xs",
    "--text-sm",
    "--text-md",
    "--text-lg",
    "--text-xl",
    "--text-2xl",
    "--text-3xl",
    "--text-4xl",
  ],
  /**
   * The spacing scale. Published so an extension's layout sits on the
   * same rhythm as the app around it rather than next to it.
   *
   * These steps are the ones igni already used — they were written as
   * literals in three hundred and seventy-five places, which is why
   * adopting them changed nothing on screen.
   */
  space: [
    "--space-1",
    "--space-2",
    "--space-3",
    "--space-4",
    "--space-5",
    "--space-6",
    "--space-7",
    "--space-8",
    "--space-10",
    "--space-12",
    "--space-16",
  ],
  /**
   * Layout the host asks of the page. `--inset-top` is how far down the
   * page's scrolling content has to start: the frame reaches up under the
   * host's fixed chrome, where content scrolls under it and fades like the
   * chat. Pad the top of your scrolling content by it:
   * `padding-top: var(--inset-top, 0px)`. Absent when nothing is drawn
   * over the frame. `@ignite-ember/ui-css` already leaves it at the page root.
   */
  layout: ["--inset-top"],
} as const;

/**
 * Every published token name, flat.
 *
 * Derived rather than listed. A second list would be a second place
 * to forget — and the groups above are an object literal, where a
 * repeated key silently keeps only the last one. That happened: the
 * type scale was added as `text`, which was already the foreground
 * colours, and `--fg` disappeared without a word.
 */
export const TOKEN_NAMES: readonly string[] =
  Object.values(PUBLISHED_TOKENS).flat();

/** Token name → current value. */
export type ThemeTokens = Record<string, string>;

/**
 * Read the published tokens as they are right now.
 *
 * Computed values, not declared ones: a token defined in a media
 * query or overridden by a `data-theme` attribute resolves here to
 * what the user is actually looking at, which is the only answer
 * worth sending.
 *
 * @param root — the element whose computed styles are read; the
 *   document's own root by default.
 */
export function readThemeTokens(
  root: Element = document.documentElement,
): ThemeTokens {
  const computed = getComputedStyle(root);
  const out: ThemeTokens = {};
  for (const name of TOKEN_NAMES) {
    const value = computed.getPropertyValue(name).trim();
    // A token the host has not defined is omitted rather than sent
    // empty: the guest's stylesheet carries a fallback for each, and
    // an empty string would override it with nothing.
    if (value) out[name] = value;
  }
  return out;
}

/**
 * Apply tokens inside the extension's own document.
 *
 * Called by the guest bridge. Separate from reading them so the two
 * halves can be tested without a frame between them. A layout token
 * (`--inset-top`) the host stops sending is removed from `root`, so the
 * page falls back to its default rather than keeping the last value.
 *
 * @param tokens — what to apply: each published name and the value it
 *   takes.
 * @param root — the element they are applied to.
 */
export function applyThemeTokens(tokens: ThemeTokens, root: HTMLElement): void {
  for (const [name, value] of Object.entries(tokens)) {
    // Only published names, even though the host is trusted: a typo
    // on our side should not silently define something in theirs.
    if (TOKEN_NAMES.includes(name)) root.style.setProperty(name, value);
  }
  // A layout request the host stops sending no longer holds: the page
  // goes back to its fallback rather than keeping the last one.
  for (const name of PUBLISHED_TOKENS.layout) {
    if (!(name in tokens) && root.style.getPropertyValue(name)) root.style.removeProperty(name);
  }
}
