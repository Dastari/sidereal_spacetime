import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("tests one matched Babylon pair and restores both pins on failure", () => {
  const cwd = mkdtempSync(join(tmpdir(), "babylon-compare-"));
  try {
    const ref = "a".repeat(40);
    const cache = join(cwd, ".runtime/babylon", ref);
    mkdirSync(cache, { recursive: true });
    mkdirSync(join(cwd, "package"));
    const pins = ["core", "loaders"].map((name) => {
      const dir = join(cwd, "node_modules/@babylonjs", name);
      mkdirSync(dir, { recursive: true });
      const pin = join(dir, "package.json");
      const data = { name: "@babylonjs/" + name, version: "9.40.0" };
      writeFileSync(pin, JSON.stringify(data));
      // Source packages can carry the exact same version as a release.
      writeFileSync(
        join(cwd, "package/package.json"),
        JSON.stringify({ ...data, candidate: true }),
      );
      execFileSync("tar", ["-czf", join(cache, name + ".tgz"), "package"], {
        cwd,
      });
      return pin;
    });
    const result = spawnSync(
      process.execPath,
      [
        resolve("scripts/babylon-compare.mjs"),
        ref,
        "--pair",
        process.execPath,
        "-e",
        `const pair = process.argv.slice(1).map(path => !!require(path).candidate);
       require("node:fs").appendFileSync("runs", pair + "\\n");
       if (pair[0]) process.exit(1);`,
        ...pins,
      ],
      { cwd },
    );
    expect(result.status).toBe(1);
    expect(readFileSync(join(cwd, "runs"), "utf8")).toBe(
      "false,false\ntrue,true\n",
    );
    for (const pin of pins)
      expect(JSON.parse(readFileSync(pin, "utf8")).candidate).toBeUndefined();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
