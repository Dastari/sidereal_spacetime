import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import inset from "./construction-inset-visuals.json";

const root = new URL("../../../", import.meta.url);

it("the inset wall package still names the bytes of the files it was built from (#442)", () => {
  // The design records of the art library are in the archive, not in the repository.
  const here = Object.entries(inset.sourcePins).filter(([path]) =>
    existsSync(new URL(path, root)),
  );
  expect(here.length).toBeGreaterThan(3);
  for (const [path, sha256] of here)
    expect(
      createHash("sha256")
        .update(readFileSync(new URL(path, root)))
        .digest("hex"),
      path,
    ).toBe(sha256);
});
