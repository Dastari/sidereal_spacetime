import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  BASTION_REPAIR_FIT,
  FED_SENTINEL,
  PREFAB_SHIPS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { afterAll, expect, it } from "vitest";
import { gunKitPiece, gunMuzzles, SHIP_GUN_FOOT_M } from "../gun-kit/pieces";
import { gunPlinth, raisePlate } from "../gun-kit/plinths";
import { playback, type Playback } from "../orbital-motion";
import { articulateParts } from "../orbital-parts";
import { gunLampLevel, gunLamps } from "./gun-lamps";

const engine = new NullEngine(),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
afterAll(() => {
  scene.dispose();
  engine.dispose();
});
const lamp = (name: string, mount: string) => {
  const mesh = CreateBox(name, {}, scene),
    material = new PBRMaterial(name, scene);
  mesh.material = material;
  mesh.metadata = { gunLamp: mount };
  return { mesh, material };
};

it("shows the state of each gun by its own lamps", () => {
  const power = lamp("emit_a@gun~yaw", "mount:a"),
    armed = lamp("emit_w@gun~yaw", "mount:a"),
    glow = lamp("emit_c@gun~yaw", "mount:a"),
    other = lamp("emit_a@gun~yaw", "mount:b");
  const headings = new Map<string, number>(),
    active = new Set<string>(),
    faults = new Map<string, "off">(),
    controls: Playback = {
      ...playback(),
      mountHeadings: headings,
      activeMounts: active,
      mountFaults: faults,
    };
  const step = gunLamps(
      [power, armed, glow, other].map(({ mesh }) => mesh),
      controls,
    )!,
    run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.05) step(0.05);
      return [power, armed, glow].map((l) => l.material.emissiveIntensity);
    };
  const [idle, dark, calm] = run(1);
  expect(idle).toBeGreaterThan(0);
  expect(dark).toBe(0);
  headings.set("mount:a", 0.4);
  const [aimed, amber] = run(1);
  expect(aimed).toBeGreaterThan(idle!);
  expect(amber).toBeGreaterThan(0);
  active.add("mount:a");
  step(0.001);
  expect(power.material.emissiveIntensity).toBeGreaterThan(aimed!);
  // The other gun of the ship stays at rest.
  expect(other.material.emissiveIntensity).toBe(idle);
  active.clear();
  expect(run(8)).toEqual([idle, dark, calm]);
  faults.set("mount:a", "off");
  expect(run(1)).toEqual([0, 0, 0]);
  expect(other.material.emissiveIntensity).toBe(idle);
  faults.clear();
  controls.supply = 0;
  run(1);
  expect(other.material.emissiveIntensity).toBe(0);
  expect(gunLampLevel("emit_c@gun", "off")).toBe(0);
});

it("leaves a gun without power as it stands and lets its barrels sink", () => {
  const id = "autocannon.md",
    [, y, z] = gunMuzzles(id)[0]!,
    muzzle = new Vector3(0, y + SHIP_GUN_FOOT_M, z),
    barrels = CreateBox("barrels", { size: 1 }, scene);
  barrels.bakeTransformIntoVertices(
    Matrix.Translation(0, muzzle.y, muzzle.z / 2),
  );
  barrels.metadata = {
    orbitalJoint: "recoil",
    orbitalPiece: "module." + id,
    orbitalFrame: Matrix.Translation(5, 3, 2),
  };
  barrels.bakeTransformIntoVertices(Matrix.Translation(5, 3, 2));
  const headings = new Map([["mount:gun", Math.PI / 2]]),
    controls: Playback = { ...playback(), mountHeadings: headings };
  barrels.metadata.authoredStudy = {
    placementRanges: [{ object: "mount:gun" }],
  };
  const step = articulateParts([barrels], controls)!,
    tip = () =>
      Vector3.TransformCoordinates(
        muzzle.add(new Vector3(5, 3, 2)),
        barrels.computeWorldMatrix(true),
      ).subtract(new Vector3(5, 3, 2));
  expect(step(0.05)).toBe(false);
  const aimed = tip();
  expect(aimed.x).toBeCloseTo(z);
  expect(aimed.y).toBeCloseTo(muzzle.y);
  expect(aimed.z).toBeCloseTo(0);
  controls.supply = 0;
  expect(step(0.05)).toBe(true);
  for (let i = 0; i < 30; i++) step(0.05);
  expect(step(0.05)).toBe(false);
  const down = tip(),
    reach = -z + gunKitPiece(id)!.pivot![2];
  expect(down.y - aimed.y).toBeCloseTo(-Math.sin((8 * Math.PI) / 180) * reach);
  expect(down.x).toBeLessThan(0);
  expect(down.z).toBeCloseTo(0);
  controls.supply = 1;
  for (let i = 0; i < 30; i++) step(0.05);
  expect(tip().subtract(aimed).length()).toBeCloseTo(0);
});

it("knows every gun whose barrels sweep over equipment beside it", () => {
  const catalog = defaultPrefabComponentCatalog(),
    met = new Set<string>();
  for (const doc of [
    ...PREFAB_SHIPS,
    ...WATCH_SHIPS,
    FED_SENTINEL,
    BASTION_REPAIR_FIT,
  ]) {
    const arcs = new Map(
        prefabMountArcs(doc, catalog).map((arc) => [arc.mount, arc]),
      ),
      rows = prefabShipObjects(doc, catalog);
    for (const gun of rows) {
      const kit = gunKitPiece(gun.componentId ?? "");
      if (gun.attach !== "top" || !kit?.pivot) continue;
      const arc = arcs.get(gun.sourceId),
        [x, y] = arc?.at ?? [
          (gun.min[0]! + gun.max[0]!) / 2,
          (gun.min[1]! + gun.max[1]!) / 2,
        ],
        muzzles = gunMuzzles(gun.componentId!),
        tip = -muzzles[0]![2],
        wide = Math.max(...muzzles.map((m) => Math.abs(m[0]))) + 0.25,
        // Underside of the barrels, without a raised plate.
        low = gun.min[2]! + SHIP_GUN_FOOT_M + muzzles[0]![1] - 0.3,
        first = (gun.max[1]! - gun.min[1]!) / 2,
        turns = arc?.kind === "turret";
      for (const other of rows) {
        if (other === gun || other.max[2]! <= low || other.min[2]! > low + 0.8)
          continue;
        let hit = false;
        for (let step = 0; step < (turns ? 72 : 1) && !hit; step++) {
          const angle = (arc?.boresightRad ?? 0) + (step * Math.PI) / 36,
            c = Math.cos(angle),
            s = Math.sin(angle);
          for (let along = first; along <= tip && !hit; along += 0.1)
            for (const side of [-wide, 0, wide]) {
              const px = x! + c * along - s * side,
                py = y! + s * along + c * side;
              hit ||=
                px > other.min[0]! &&
                px < other.max[0]! &&
                py > other.min[1]! &&
                py < other.max[1]!;
            }
        }
        if (hit) met.add(`${doc.id} ${gun.sourceId} > ${other.componentId}`);
      }
    }
  }
  // Boxes are larger than the models, so each pair here was measured with the models.
  expect([...met].sort()).toEqual([
    // The fixed laser passes beside the beacon.
    "au.l.cathedral lance-s > relay-beacon.md",
    // The drone bay of the repair version.
    "fed.l.bastion flak > drone-bay.lg",
    // Both guns clear each other because the autocannon stands higher.
    "rj.l.maw flak > autocannon.lg",
    "rj.l.maw guns > flak-cannon.md",
    "rj.l.maw guns > missile-pod.lg",
    "rj.s.jackal flak > autocannon.md",
  ]);
  expect(gunPlinth("rj.l.maw", "guns")).toBe(1.8);
  expect(gunPlinth("fed.l.bastion", "flak")).toBe(0.3);
  expect(gunPlinth("rj.s.jackal", "flak")).toBe(0.45);
  expect(gunPlinth("fed.s.wren", "guns")).toBe(0);
  const plate = raisePlate(
    { positions: [1, 0, 1, 1, SHIP_GUN_FOOT_M, 1], normals: [], indices: [] },
    0.5,
  );
  expect(plate.positions[1]).toBe(0);
  expect(plate.positions[4]).toBeCloseTo(SHIP_GUN_FOOT_M + 0.5);
});

it("keeps idle gun lamps freezable and unfreezes on demand when state changes", () => {
  const armed = lamp("emit_w@gun~yaw", "mount:freeze");
  const active = new Set<string>();
  const controls: Playback = {
    ...playback(),
    activeMounts: active,
  };
  const step = gunLamps([armed.mesh], controls)!;
  expect(armed.material.metadata?.mutableMaterial).toBeFalsy();
  // Settle to idle, then freeze as static-material-freeze does.
  for (let i = 0; i < 10; i++) step(0.1);
  armed.material.freeze();
  expect(armed.material.isFrozen).toBe(true);
  // Steady idle frames leave the material frozen.
  step(0.05);
  expect(armed.material.isFrozen).toBe(true);
  // Firing immediately unfreezes and updates emissiveIntensity.
  active.add("mount:freeze");
  step(0.05);
  expect(armed.material.isFrozen).toBe(false);
  expect(armed.material.emissiveIntensity).toBeGreaterThan(0);
});
