import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { manifest } from "@sidereal/render/orbital-kit";
import { readOrbitalKit } from "@sidereal/render/orbital-kit";
import { gunKitPiece } from "@sidereal/render/gun-kit";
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
    for (const [id, { bytes, sha256 }] of kit.pieces) {
      const hash = await crypto.subtle.digest(
        "SHA-256",
        Uint8Array.from(bytes),
      );
      expect(Buffer.from(hash).toString("hex")).toBe(sha256);
      const blob = Buffer.from(bytes);
      const json = JSON.parse(
        blob.toString("utf8", 20, 20 + blob.readUInt32LE(12)),
      );
      const slots: string[] = json.materials.map(
        (m: { name: string }) => m.name,
      );
      if (/^(module|thermal|battery|drive|reactor|munition)\./.test(id)) {
        expect(
          slots.some(
            (name) =>
              name.includes("~") ||
              /^(core|alarm|rotor|ion|trace|emit_|scr_|screen)/.test(name),
          ),
          id,
        ).toBe(true);
      }
      if (
        /^(module\.torpedo-launcher|battery\.(missile-pod|torpedo-launcher))\./.test(
          id,
        )
      ) {
        const doors = new Set(
          slots
            .map((name) => name.split("~")[1])
            .filter((tag) => tag && tag !== "load"),
        );
        expect(
          [new Set(["slideL", "slideR"]), new Set(["slideUp", "slideDown"])],
          id,
        ).toContainEqual(doors);
      }
      if (id.includes("point-defense"))
        expect(
          slots.some((n) => n.endsWith("~rotor0")),
          id,
        ).toBe(true);
      if (id.includes("sensor-dish") || id.includes("radar-array")) {
        expect(
          slots.some((n) => n.endsWith("~scan")),
          id,
        ).toBe(true);
        expect(
          slots.some((n) => !n.includes("~")),
          id,
        ).toBe(true);
      }
      if (id.startsWith("thermal.")) {
        expect(
          slots.some((n) => n.includes("~blower")),
          id,
        ).toBe(true);
        expect(
          slots.some((n) => n.includes("~louver")),
          id,
        ).toBe(true);
      }
      // Guns of the shared kit and the medical bed wear plain paint, so none of their faces has a place on a texture.
      const gun = gunKitPiece(id.replace("module.", "")),
        plain = !!gun || id === "prop.props_quarters.bed_single";
      // Every gun turns but the torpedo launcher.
      if (gun)
        expect(slots.some((n) => n.endsWith("~yaw"))).toBe(
          !gun.side || !!gun.axis,
        );
      for (const p of json.meshes[0].primitives)
        expect(p.attributes.TEXCOORD_0 === undefined, id).toBe(plain);
    }
    data[data.length - 1] ^= 1;
    await expect(readOrbitalKit([file()])).rejects.toThrow("mismatch");
  },
);
