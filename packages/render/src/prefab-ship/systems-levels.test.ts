import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { componentPaint } from "@sidereal/content/ship-component-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { technologyPieces } from "@sidereal/content/technology-art";
import { plainPartId } from "@sidereal/content/technology";
import "../gltf2-loader";
import { takesCover } from "../machine-damage";
import { effectPattern } from "../orbital-effects";
import { machineryMotion, playback } from "../orbital-motion";
import { fleetAsset } from "./fleet-test-assets";
import { fleetUrl } from "./fleet-components";
import { manifest } from "./orbital-kit";

const systems = technologyPieces.filter(({ id }) =>
  /^module\.(armor-plate|solar-array|aux-generator|computer-core|tractor-projector)\./.test(
    id,
  ),
);
async function bytes(sha: string) {
  return new Uint8Array(await (await fleetAsset(fleetUrl(sha))).arrayBuffer());
}

it("keeps armour batchable and the original cell glass blue in every ship theme", async () => {
  expect(systems).toHaveLength(52);
  for (const pin of [...manifest.pieces, ...systems]) {
    if (!/^module\.(armor-plate|solar-array)\./.test(pin.id)) continue;
    const data = Buffer.from(await bytes(pin.sha256));
    const glb = JSON.parse(
      data.toString("utf8", 20, 20 + data.readUInt32LE(12)),
    );
    const names: string[] = glb.materials.map((m: { name: string }) => m.name);
    if (pin.id.includes("armor-plate")) {
      expect(takesCover(pin.id)).toBe(true);
      expect(names).toContain("emit_b");
      expect(names.some((n) => n.includes("~"))).toBe(false);
      const expected = pin.id.includes(".light.")
        ? 4
        : pin.id.includes(".reactive.")
          ? 6
          : 5;
      expect(glb.meshes[0].primitives, pin.id).toHaveLength(expected);
    } else {
      const cells = names.filter((n) =>
        /^(blue|x_bridge_navyblue)(~|$)/.test(n),
      );
      expect(cells.length).toBeGreaterThanOrEqual(2);
      for (const theme of Object.values(SHIP_THEMES))
        for (const name of cells) {
          const colour = componentPaint(theme.id, pin.id, name);
          expect(colour).toEqual(
            componentPaint(theme.id, plainPartId(pin.id), name.split("~")[0]!),
          );
          expect(colour![2]).toBeGreaterThan(3 * colour![1]);
        }
    }
  }
});

it("runs each upgraded assembly through start, work, heat, damage, failure and repair", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    for (const pin of systems) {
      if (pin.id.includes("armor-plate")) continue;
      const asset = await LoadAssetContainerAsync(
        await bytes(pin.sha256),
        scene,
        { pluginExtension: ".glb" },
      );
      const mount = "mount:system";
      for (const mesh of asset.meshes) {
        mesh.metadata = {
          orbitalJoint: mesh.material?.name.split("~")[1],
          authoredStudy: {
            placementRanges: [{ piece: pin.id, object: mount }],
          },
        };
      }
      const joint = (name: string) =>
        asset.meshes.find((m) => m.metadata.orbitalJoint === name)!;
      const cover = joint("powerCover");
      const fin = joint("powerFin1").material as PBRMaterial;
      const tractor = pin.id.includes("tractor-projector");
      if (tractor) expect(effectPattern(pin.id)).toBe("tractor");
      const moving = joint(
        tractor
          ? "projector"
          : pin.id.includes("solar-array")
            ? "powerLeaf0"
            : "fan0",
      );
      const screen =
        pin.id.includes("computer-core") || pin.id.includes("aux-generator");
      const light = joint(screen ? "powerTrace0" : "powerEdge0")
        .material as PBRMaterial;
      const controls = playback();
      const step = machineryMotion(asset.meshes, controls)!;
      controls.state = "off";
      step(0.1);
      expect(light.emissiveIntensity).toBe(0);
      controls.state = "running";
      step(0.1);
      expect(light.emissiveIntensity).toBeGreaterThan(0);
      controls.machines = new Map([[mount, { load: 0.8 }]]);
      for (let i = 0; i < 30; i++) step(0.1);
      if (!pin.id.includes("computer-core"))
        expect(moving.rotationQuaternion!.w).not.toBe(1);
      expect(fin.emissiveIntensity).toBe(0);
      controls.state = "overload";
      step(0.1);
      expect(fin.emissiveIntensity).toBeGreaterThan(0);
      controls.state = "running";
      controls.damage = new Map([[mount, 0.6]]);
      step(0.1);
      expect(cover.isEnabled()).toBe(true);
      expect(light.emissiveColor.r).toBe(1);
      controls.damage = new Map([[mount, 1]]);
      step(0.1);
      expect(cover.isEnabled()).toBe(false);
      expect(light.emissiveIntensity).toBe(0);
      controls.damage = undefined;
      step(0.1);
      expect(cover.isEnabled()).toBe(true);
      expect(light.emissiveIntensity).toBeGreaterThan(0);
      asset.dispose();
    }
  } finally {
    engine.dispose();
  }
});
