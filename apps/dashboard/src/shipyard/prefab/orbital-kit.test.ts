import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { manifest } from "@sidereal/render/orbital-kit";
import { readOrbitalKit } from "@sidereal/render/orbital-kit";
import { readAuthoredTemplateKit } from "@sidereal/content/authored-template-kit";
import source from "../../../../../assets/runtime/ship-study/template-authored-r001/manifest.json";

const pins = manifest.pieces;
it("fits the native piece IDs and reduces the unique geometry budget", () => {
  const kit = readAuthoredTemplateKit(source);
  expect(new Set(pins.map((p) => p.id)).size).toBe(pins.length);
  for (const p of kit.pieces)
    expect(pins.find((pin) => pin.id === p.id)?.triangles).toBeLessThan(
      p.triangles,
    );
  expect(pins.filter((p) => p.id.startsWith("marking."))).toHaveLength(4);
});
it("refuses missing or wrong-sized review packs", async () => {
  await expect(readOrbitalKit([])).rejects.toThrow("Choose");
  await expect(
    readOrbitalKit([new File([], "orbital.kit.gz")]),
  ).rejects.toThrow("Choose");
});
const pack = readFileSync(
  new URL(
    "../../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
    import.meta.url,
  ),
);
// CI may have only LFS pointers for unpublished art.
it.skipIf(pack.toString("ascii", 0, 7) === "version")(
  "checks every local GLB, coating and UV channel, and refuses a single changed byte",
  async () => {
    const data = Uint8Array.from(pack);
    const file = () => new File([data], "orbital.kit.gz");
    const kit = await readOrbitalKit([file()]);
    expect(kit.maps.length).toBe(512 * 512 * 12);
    expect(kit.pieces.size).toBe(pins.length);
    for (const { bytes, sha256 } of kit.pieces.values()) {
      const hash = await crypto.subtle.digest(
        "SHA-256",
        Uint8Array.from(bytes),
      );
      expect(Buffer.from(hash).toString("hex")).toBe(sha256);
      const blob = Buffer.from(bytes);
      const json = JSON.parse(
        blob.toString("utf8", 20, 20 + blob.readUInt32LE(12)),
      );
      for (const p of json.meshes[0].primitives)
        expect(p.attributes.TEXCOORD_0).toBeDefined();
    }
    data[data.length - 1] ^= 1;
    await expect(readOrbitalKit([file()])).rejects.toThrow("mismatch");
  },
);
