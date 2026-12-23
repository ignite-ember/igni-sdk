/** What a file is from its name, and the folders and searches made from one flat path list. */

import { describe, expect, it } from "vitest";

import { browse, classify, find, findFiles, imageDataUrl, looksBinary, parentDir, subsequence } from "./fileModel.js";

const PATHS = [
  "alembic.ini",
  "CHANGELOG.md",
  ".coverage",
  "app/__init__.py",
  "app/config.py",
  "app/api/routes.py",
  "app/api/deps.py",
  "app/db/models.py",
  "tools/build.py",
];

describe("browse", () => {
  it("lists one folder's immediate children, folders first then files, hidden names last", () => {
    const rows = browse(PATHS, "");
    expect(rows.map((r) => `${r.kind}:${r.name}`)).toEqual([
      "dir:app",
      "dir:tools",
      "file:alembic.ini",
      "file:CHANGELOG.md",
      "file:.coverage",
    ]);
  });

  it("collapses a subfolder's files to a single folder row", () => {
    const rows = browse(PATHS, "app");
    expect(rows.map((r) => `${r.kind}:${r.name}`)).toEqual([
      "dir:api",
      "dir:db",
      "file:__init__.py",
      "file:config.py",
    ]);
  });

  it("gives a descended folder row its full project-relative path", () => {
    const api = browse(PATHS, "app").find((r) => r.name === "api");
    expect(api?.path).toBe("app/api");
  });
});

describe("parentDir", () => {
  it("walks up one level, bottoming out at the root", () => {
    expect(parentDir("app/api")).toBe("app");
    expect(parentDir("app")).toBe("");
    expect(parentDir("")).toBe("");
  });
});

describe("subsequence", () => {
  it("matches gaps but keeps order", () => {
    expect(subsequence("config.py", "cfg")).toBe(true);
    expect(subsequence("config.py", "gfc")).toBe(false);
    expect(subsequence("anything", "")).toBe(true);
  });
});

describe("findFiles", () => {
  it("ranks a name-prefix hit above a mere subsequence, and caps", () => {
    const { rows, capped } = findFiles(PATHS, "config", 10);
    expect(rows[0].path).toBe("app/config.py");
    expect(capped).toBe(false);
  });

  it("reports when the result is cut to the limit", () => {
    const { rows, capped } = findFiles(PATHS, "py", 2);
    expect(rows).toHaveLength(2);
    expect(capped).toBe(true);
  });
});

describe("find", () => {
  it("answers a name in any case, nothing for blanks, and stops at its limit", () => {
    expect(find(PATHS, "ROUTES").map((e) => e.path)).toEqual(["app/api/routes.py"]);
    expect(find(PATHS, "  ")).toEqual([]);
    expect(find(PATHS, "p", 2)).toHaveLength(2);
  });

  it("puts a name that starts with the word first, then the shortest path", () => {
    expect(find(["x/y/zapp.py", "deep/app.py", "app.py", "a/p/p"], "app").map((e) => e.path)).toEqual([
      "app.py",
      "deep/app.py",
      "x/y/zapp.py",
      "a/p/p",
    ]);
  });
});

describe("folders no file lives in", () => {
  const FOLDERS = ["made", "app/empty", "app/empty/deeper"];

  it("browse lists a just-made folder beside the ones files name", () => {
    expect(browse(PATHS, "", FOLDERS).map((r) => `${r.kind}:${r.name}`)).toContain("dir:made");
    expect(browse(PATHS, "app", FOLDERS).map((r) => `${r.kind}:${r.name}`)).toContain("dir:empty");
    expect(browse(PATHS, "app/empty", FOLDERS).map((r) => `${r.kind}:${r.name}`)).toEqual([
      "dir:deeper",
    ]);
  });

  it("a folder named by both a file and the folder list is one row", () => {
    const rows = browse(PATHS, "", ["app"]).filter((r) => r.name === "app");
    expect(rows).toHaveLength(1);
  });
});

describe("classify", () => {
  it("names markdown, image, pdf and binary by extension", () => {
    expect(classify("docs/README.md")).toBe("markdown");
    expect(classify("a/logo.PNG")).toBe("image");
    expect(classify("a/report.pdf")).toBe("pdf");
    expect(classify("a/bundle.zip")).toBe("binary");
    expect(classify("a/font.woff2")).toBe("binary");
    expect(classify("a/icon.svg")).toBe("image");
  });

  it("draws an image from the media type named, else its extension's", () => {
    expect(imageDataUrl("a.png", "image/png", "QQ==")).toBe("data:image/png;base64,QQ==");
    expect(imageDataUrl("a.svg", "", "QQ==")).toBe("data:image/svg+xml;base64,QQ==");
    expect(imageDataUrl("a.JPG", "", "QQ==")).toBe("data:image/jpeg;base64,QQ==");
  });

  it("treats code and unknown extensions as text", () => {
    expect(classify("src/app.ts")).toBe("text");
    expect(classify("Makefile")).toBe("text");
    expect(classify("a/data.weirdext")).toBe("text");
    expect(classify("")).toBe("text");
    // Names an object already has are extensions like any other.
    expect(classify("a.constructor")).toBe("text");
    expect(imageDataUrl("a.constructor", "", "")).toBe("data:application/octet-stream;base64,");
  });
});

describe("looksBinary", () => {
  it("catches a NUL byte that no real source carries", () => {
    expect(looksBinary("plain text\nmore")).toBe(false);
    expect(looksBinary("PK\u0003\u0004\u0000garbage")).toBe(true);
  });
});
