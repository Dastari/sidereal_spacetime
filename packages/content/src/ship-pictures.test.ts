import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { prefabById } from "./prefabs";
import { shipPictureFile } from "./ship-pictures";
import pictures from "./ship-pictures.catalog.json";
import { YARD_SHIPS } from "./yard-ships";

const root = new URL("../../../", import.meta.url).pathname;

it("has a picture from above of every ship of the yard, as its design is now", () => {
  for (const id of YARD_SHIPS) expect(shipPictureFile(id), id).toBeDefined();
  for (const [id, { revision, sha256 }] of Object.entries(pictures)) {
    expect(
      prefabById(id)?.revision,
      `${id} has changed. Take its picture again: node scripts/prefab-render-harness/ship-pictures.mjs ${id}`,
    ).toBe(revision);
    const file = readFileSync(
      `${root}assets/runtime/ship-components/pictures-r001/${id}.webp`,
    );
    expect(createHash("sha256").update(file).digest("hex"), id).toBe(sha256);
  }
});
