import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createSpaceEnvironment } from ".";

const file = (name: string) =>
  readFileSync(
    new URL(`../../../../assets/runtime/environment/${name}`, import.meta.url),
  );

test("the first picture waits for small copies of both sky pictures", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    environment = createSpaceEnvironment(scene);
  const names = scene.textures
    .map((texture) => texture.name)
    .filter((name) => name.startsWith("/assets/environment/"))
    .map((name) => name.slice("/assets/environment/".length));
  environment.dispose();
  scene.dispose();
  engine.dispose();
  expect(names.sort()).toEqual(["orion-veil-v1.webp", "veil-nebula-v1.webp"]);
  let bytes = 0;
  for (const name of names) {
    const webp = file(name),
      png = file(name.replace(".webp", ".png"));
    // Lossy WebP: a "VP8 " frame with its size after the start code.
    expect(webp.toString("latin1", 8, 16)).toBe("WEBPVP8 ");
    const vp8 = webp.indexOf(Buffer.from([0x9d, 0x01, 0x2a])) + 3;
    expect([webp.readUInt16LE(vp8), webp.readUInt16LE(vp8 + 2)]).toEqual([
      png.readUInt32BE(16),
      png.readUInt32BE(20),
    ]);
    bytes += webp.length;
  }
  expect(bytes).toBeLessThan(700_000);
});
