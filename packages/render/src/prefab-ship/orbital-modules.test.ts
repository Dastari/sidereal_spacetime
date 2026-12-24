import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import content from "@sidereal/content/ship-components.v1.json";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { manifest, readOrbitalKit } from "./orbital-kit";
import { gunKitPiece, SHIP_GUN_FOOT_M } from "../gun-kit/pieces";
import { hasPlacedPilotChair } from "./authored-template-objects";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";

const pack = readFileSync(
  new URL(
    "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
    import.meta.url,
  ),
);
const idFor = (id: string, family: string) =>
  id.startsWith("reactor.")
    ? id
    : (family === "propulsion" ? "drive." : "module.") + id;
it.skipIf(pack.toString("ascii", 0, 7) === "version")(
  "fits every exported model to its own mounting plane, hardware clearance and motion budget",
  async () => {
    const kit = await readOrbitalKit([
      new File([Uint8Array.from(pack)], "orbital.kit.gz"),
    ]);
    const hashes = new Set<string>();
    for (const { id, family, mount, kind } of content.components) {
      const piece = kit.pieces.get(idFor(id, family))!;
      expect(piece, id).toBeDefined();
      hashes.add(piece.sha256);
      expect(piece.triangles, id).toBeLessThanOrEqual(
        ["reactor", "warp-drive"].includes(kind) ? 16000 : 6000,
      );
      const buf = Buffer.from(piece.bytes);
      const gltf = JSON.parse(
        buf.toString("utf8", 20, 20 + buf.readUInt32LE(12)),
      );
      const bounds = gltf.meshes[0].primitives.map(
        (p: { attributes: { POSITION: number } }) =>
          gltf.accessors[p.attributes.POSITION],
      );
      const min = (i: number) =>
        Math.min(...bounds.map((b: { min: number[] }) => b.min[i]));
      const max = (i: number) =>
        Math.max(...bounds.map((b: { max: number[] }) => b.max[i]));
      const low = [min(0), -max(2), min(1)],
        high = [max(0), -min(2), max(1)];
      const [a, b] = mount.envelopeM.map((v) => v.slice());
      if (mount.frame === "interior" && kind !== "hatch") {
        // The extra large jump drive stands under a raised roof.
        if (id !== "warp-drive.xl") b[2] = Math.min(b[2], 37 / 16);
        mount.cells.forEach((c, i) => {
          a[i] = Math.max(a[i], -c / 2 + 0.125);
          b[i] = Math.min(b[i], c / 2 - 0.125);
        });
      }
      const gun = gunKitPiece(id);
      if (gun && !gun.side) {
        // Roof guns follow the mount standard: whole tiles at the roof, barrels and body may stand over it.
        const [size] = mount.cells;
        a[1] = -(size + 1) * 0.6;
        b[1] = 2 * size;
        b[2] = Math.max(b[2], 1.3 * size + SHIP_GUN_FOOT_M);
      }
      for (let i = 0; i < 3; i++) {
        expect(low[i], id).toBeGreaterThanOrEqual(a[i] - 1e-5);
        expect(high[i], id).toBeLessThanOrEqual(b[i] + 1e-5);
      }
      expect(mount.frame === "face" ? high[1] : low[2], id).toBeCloseTo(0, 4);
      if (family === "propulsion" && mount.frame === "face") {
        expect(piece.exits?.length, id).toBeGreaterThan(0);
        for (const [x, y, z, radius] of piece.exits!) {
          expect(y, id).toBeCloseTo(low[1]);
          expect(radius, id).toBeGreaterThan(0);
          expect(
            x > low[0] && x < high[0] && z > low[2] && z < high[2],
            id,
          ).toBe(true);
        }
      }
    }
    expect(hashes.size).toBe(content.components.length);
  },
);
it("uses rigid placements across the fleet and never bakes closed leaves over doors", () => {
  const catalog = defaultPrefabComponentCatalog();
  const models = new Map(
    manifest.pieces.map((pin) => [pin.id, { ...pin, bytes: new Uint8Array() }]),
  );
  for (const doc of PREFAB_SHIPS) {
    const dressed = dressShip(doc, { catalog });
    const plan = authoredTemplatePropulsion(
      dressed,
      new Map(),
      catalog,
      models,
    );
    for (const row of plan.instances) {
      expect(row.piece).toMatch(/^(module|drive|reactor)\./);
      for (const axis of row.matrix.slice(0, 3))
        expect(Math.hypot(...axis.slice(0, 3))).toBeCloseTo(1);
    }
    for (const c of dressed.components) {
      if (c.placement.mount.attach === "edge")
        expect(plan.replacedMounts.has(c.mount)).toBe(false);
      // With a pilot chair of its own, a ship's helm is a desk and not the kit's chair.
      else
        expect(plan.replacedMounts.has(c.mount), c.component).toBe(
          !(
            c.component === "console.navigation.sm" &&
            hasPlacedPilotChair(dressed)
          ),
        );
    }
  }
});
