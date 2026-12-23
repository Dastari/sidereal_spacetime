import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { it, expect } from "vitest";
import {
  paintFamily,
  tintShipPaint,
  configureShipBatches,
  shipBatchesEnabled,
} from "./ship-palette";

it("retains separate finishes, placement identities and repaints disjoint vertices", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    expect(shipBatchesEnabled(scene)).toBe(false);
    configureShipBatches(scene);
    expect(shipBatchesEnabled(scene)).toBe(true);
    const a = new PBRMaterial("trim", scene),
      b = new PBRMaterial("secondary", scene);
    a.roughness = b.roughness = 0.38;
    a.albedoColor.set(0.25, 0, 0);
    expect(paintFamily(a, false)).toBeTruthy();
    expect(paintFamily(a, false)).toEqual(paintFamily(b, false));
    expect(paintFamily(a, true)).not.toEqual(paintFamily(b, false));
    b.clearCoat.intensity = 0.18;
    expect(paintFamily(a, false)).toEqual(paintFamily(b, false));
    a.clearCoat.isEnabled = b.clearCoat.isEnabled = true;
    expect(paintFamily(a, false)).not.toEqual(paintFamily(b, false));
    a.clearCoat.isEnabled = b.clearCoat.isEnabled = false;
    b.roughness = 0.2;
    expect(paintFamily(a, false)).not.toEqual(paintFamily(b, false));
    b.name = "accent~yaw";
    expect(paintFamily(a, true)).toEqual(paintFamily(b, true));
    b.name = "dark~recoil";
    expect(paintFamily(a, true)).not.toEqual(paintFamily(b, true));
    b.name = "trim~unknown";
    expect(paintFamily(b, true)).toBeUndefined();
    b.name = "secondary";
    b.alpha = 0.5;
    expect(paintFamily(b, false)).toBeUndefined();
    b.alpha = 1;
    b.emissiveColor.r = 1;
    expect(paintFamily(b, false)).toBeUndefined();
    const mesh = CreateBox("paint", {}, scene);
    mesh.metadata = {
      paintSpans: [
        { start: 0, name: "trim", colour: [0.25, 0, 0] },
        { start: 12, name: "deck", colour: [0, 0, 1] },
      ],
    };
    const indices = mesh.getIndices();
    for (const channel of [0.5, 0.75]) {
      tintShipPaint(mesh, (name) =>
        name === "trim" ? [0, channel, 0] : undefined,
      );
      expect(Array.from(mesh.getVerticesData("color")!.slice(44, 52))).toEqual([
        0,
        channel,
        0,
        1,
        0,
        0,
        1,
        1,
      ]);
      expect(mesh.getIndices()).toBe(indices);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
