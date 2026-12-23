/** The open files kept for a transport while its screen comes and goes. */
import { describe, expect, it, vi } from "vitest";

import { FilesSession, sessionOf } from "./filesSession.js";

describe("the open files", () => {
  it("opens each file once, and shows the last picked", () => {
    const s = new FilesSession();
    for (const path of ["a", "b", "a"]) s.open(path);
    expect(s.snapshot()).toMatchObject({ tabs: ["a", "b"], active: "a" });
  });

  it("takes the navigator to an opened file's folder, keeping a search, which walking ends", () => {
    const s = new FilesSession();
    s.search("util");
    s.open("src/lib/util.ts");
    expect(s.snapshot()).toMatchObject({ dir: "src/lib", query: "util" });
    s.walk("src");
    expect(s.snapshot()).toMatchObject({ dir: "src", query: "" });
    s.open("top.md");
    expect(s.snapshot().dir).toBe("");
  });

  it("keeps one file with `alone`", () => {
    const s = new FilesSession();
    s.open("a");
    s.open("b", { alone: true });
    expect(s.snapshot().tabs).toEqual(["b"]);
  });

  it("gives a closed file's place to its neighbour, and forgets its scroll", () => {
    const s = new FilesSession();
    for (const path of ["a", "b", "c"]) s.open(path);
    s.scroll.set("b", 5);
    s.show("b");
    s.close("b");
    expect(s.snapshot()).toMatchObject({ tabs: ["a", "c"], active: "c" });
    expect(s.scroll.has("b")).toBe(false);
    s.close("a");
    expect(s.snapshot().active).toBe("c");
    s.close("nowhere");
    s.close("c");
    expect(s.snapshot()).toMatchObject({ tabs: [], active: "" });
  });

  it("tells who listens until they stop, and is one per transport", () => {
    const [one, two] = [{}, {}];
    const heard = vi.fn();
    const stop = sessionOf(one).subscribe(heard);
    sessionOf(one).open("a");
    stop();
    sessionOf(one).open("b");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(sessionOf(one).snapshot().tabs).toEqual(["a", "b"]);
    expect(sessionOf(two).snapshot().tabs).toEqual([]);
  });
});
