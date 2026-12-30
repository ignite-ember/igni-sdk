/**
 * Screens inside an open sheet or stack that step back before the thing
 * holding them closes: a folder in a file browser, a page pushed in an
 * {@link IosStack}. Each answers whether it took the press; the latest
 * mounted is asked first.
 *
 * The system's back (Android's button and gesture) is the app's to
 * listen for — this package loads no platform plugin — so the app asks
 * {@link takeInnerBack} first and closes its own sheets only when no
 * screen took the press.
 */
import { useEffect, useRef } from "react";

const innerBacks: { current: () => boolean }[] = [];

/** Whether an inner screen took the press. */
export function takeInnerBack(): boolean {
  for (let i = innerBacks.length - 1; i >= 0; i--) {
    if (innerBacks[i].current()) return true;
  }
  return false;
}

/** Offer `back` to the system's back for as long as the caller is mounted. */
export function useInnerBack(back: () => boolean): void {
  const entry = useRef(back);
  useEffect(() => {
    entry.current = back;
  });
  useEffect(() => {
    const own = entry;
    innerBacks.push(own);
    return () => {
      const at = innerBacks.indexOf(own);
      if (at >= 0) innerBacks.splice(at, 1);
    };
  }, []);
}
