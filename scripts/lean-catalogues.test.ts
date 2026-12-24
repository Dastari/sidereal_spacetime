import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { leanCatalogue } from "./lean-catalogues";
import { every } from "@sidereal/content/test-every";

const FOLDER = new URL("../packages/content/src/", import.meta.url);
const catalogues = readdirSync(FOLDER).filter((name) =>
  name.endsWith(".catalog.json"),
);
/** Every value of a file with the way to it. */
function values(value: unknown, path = "", all = new Map<string, unknown>()) {
  if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value))
      values(inner, `${path}/${key}`, all);
  else all.set(path, value);
  return all;
}

describe("catalogues in the program", () => {
  it("every catalogue loses only what checks a file", () =>
    every(catalogues, (name) => {
      const whole = JSON.parse(readFileSync(new URL(name, FOLDER), "utf8")),
        before = values(whole),
        after = values(leanCatalogue(whole));
      for (const [path, value] of after) expect(before.get(path)).toBe(value);
      for (const path of before.keys())
        if (!after.has(path)) {
          expect(path).toMatch(/\/(sha256|bytes|tris)$/);
          // The name of the same file is still there.
          expect(after.has(path.replace(/[^/]+$/, "file")), path).toBe(true);
        }
    }));

  it("finds the file entries of the armour catalogues", () => {
    const text = readFileSync(
      new URL("crew-arsenal-looks.catalog.json", FOLDER),
      "utf8",
    );
    expect(text).toContain("sha256");
    expect(JSON.stringify(leanCatalogue(JSON.parse(text)))).not.toMatch(
      /sha256|"bytes"/,
    );
  });

  it("keeps an entry that says more about its file", () => {
    const clip = { file: "a.bin", sha256: "00", bytes: 1, revision: "r001" },
      icon = { sha256: "11", model: "b" };
    expect(leanCatalogue({ clip, icon })).toEqual({ clip, icon });
  });
});
