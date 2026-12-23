import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { HIDDEN_CONTACTS, SCAN_FINDS } from "./contraband-places";

/** Everything the browser gets is built from these. */
it("keeps the hidden places and the chances out of the browser", () => {
  const root = resolve(import.meta.dirname, "../../.."),
    folders = ["client/src"]
      .map((f) => join(root, "apps", f))
      .concat(
        ["canvas-ui", "content", "net", "render", "sim", "ui"].map((p) =>
          join(root, "packages", p, "src"),
        ),
      );
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/(?<!\.test)\.tsx?$/.test(name)) files.push(path);
    }
  };
  folders.forEach(walk);
  expect(files.length).toBeGreaterThan(500);
  const contacts = Object.values(HIDDEN_CONTACTS).flat(),
    secrets = [
      "contraband-places",
      "HIDDEN_CONTACTS",
      "SCAN_FINDS",
      ...contacts.flatMap((c) => [c.id, c.place]),
    ];
  expect(contacts.length).toBe(2);
  expect(Object.keys(SCAN_FINDS)).toEqual(["arch", "patrol"]);
  const told = files.filter((path) => {
    const text = readFileSync(path, "utf8");
    return (
      secrets.some((s) => text.includes(s)) ||
      // Nor any server file at all.
      /from "[^"]*packages\/world|from "@sidereal\/world/.test(text)
    );
  });
  expect(told).toEqual([]);
  // Many small files; a busy disk needs its time.
}, 60_000);
