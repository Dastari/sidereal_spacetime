import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { applyPatch } from "./babylon-patch.mjs";

// The comparison with another Babylon puts its own packages in place.
it.skipIf(process.env.SIDEREAL_BABYLON_CANDIDATE)(
  "the tests run on the patched Babylon.js that the game is built with",
  () => {
    for (const name of readdirSync("patches"))
      expect(
        applyPatch(
          resolve("."),
          readFileSync(join("patches", name), "utf8"),
          "check",
        ),
        "run: node scripts/babylon-patch.mjs",
      ).toBe(0);
  },
);

it("applies once, goes back, and touches nothing when a file is another one", () => {
  const root = mkdtempSync(join(tmpdir(), "babylon-patch-")),
    old = "one\ntwo\nthree\nfour\nfive\n",
    next = "one\n2\n2b\nthree\nfour\n5\n",
    read = (name: string) => readFileSync(join(root, name), "utf8");
  const file = (name: string) => `diff --git a/${name} b/${name}
index b2f931a67315c95c5daab3aac6de62e534808476..b1968510d5c46f33ee9245c4773280d7fe2770cd 100644
--- a/${name}
+++ b/${name}
@@ -1,5 +1,6 @@
 one
-two
+2
+2b
 three
 four
-five
+5
`;
  try {
    for (const name of ["a.js", "b.js"]) writeFileSync(join(root, name), old);
    const patch = file("a.js") + file("b.js");
    expect(applyPatch(root, patch, "check")).toBe(2);
    expect(read("a.js")).toBe(old);
    expect(applyPatch(root, patch)).toBe(2);
    expect(read("a.js")).toBe(next);
    expect(applyPatch(root, patch)).toBe(0);
    expect(applyPatch(root, patch, "undo")).toBe(2);
    expect(read("b.js")).toBe(old);
    writeFileSync(join(root, "b.js"), old + "six\n");
    expect(() => applyPatch(root, patch)).toThrow("b.js is neither");
    expect(read("a.js")).toBe(old);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
