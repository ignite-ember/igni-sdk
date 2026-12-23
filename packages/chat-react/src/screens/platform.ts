/** What the person's computer calls its clipboard key. */

/** Whether that key is ⌘ here, so that Ctrl is left to what the person types into. */
export function isApple(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}
