import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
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

it("raises every gun whose barrels sweep over another gun", () => {
  const catalog = defaultPrefabComponentCatalog(),
    met = new Set<string>();
  for (const doc of PREFAB_SHIPS) {
    const arcs = new Map(
        prefabMountArcs(doc, catalog).map((arc) => [arc.mount, arc]),
      ),
      guns = prefabShipObjects(doc, catalog).flatMap((row) => {
        const kit = gunKitPiece(row.componentId ?? "");
        if (row.attach !== "top" || !kit) return [];
        const arc = arcs.get(row.sourceId),
          half = (row.max[0] - row.min[0]) / 2;
        return [
          {
            mount: row.sourceId,
            at: arc?.at ?? [row.min[0] + half, (row.min[1] + row.max[1]) / 2],
            roof: row.min[2],
            turns: arc?.kind === "turret" && !!kit.pivot,
            // The deck gun of its size: how far its body and its barrels reach.
            body: { sm: 0.7, md: 1.2, lg: 1.8 }[
              row.componentId!.split(".")[1] as "sm" | "md" | "lg"
            ],
            tip: -gunMuzzles(row.componentId!)[0]![2],
          },
        ];
      });
    for (const a of guns)
      for (const b of guns)
        if (
          a !== b &&
          a.turns &&
          a.roof === b.roof &&
          a.body >= b.body &&
          Math.hypot(a.at[0]! - b.at[0]!, a.at[1]! - b.at[1]!) < a.tip + b.body
        )
          met.add(`${doc.id} ${a.mount}`);
  }
  expect([...met]).toEqual(["rj.l.maw guns"]);
  for (const at of met) {
    const [design, mount] = at.split(" ") as [string, string];
    expect(gunPlinth(design, mount)).toBeGreaterThan(0.6);
  }
  expect(gunPlinth("fed.s.wren", "guns")).toBe(0);
  const plate = raisePlate(
    { positions: [1, 0, 1, 1, SHIP_GUN_FOOT_M, 1], normals: [], indices: [] },
    0.5,
  );
  expect(plate.positions[1]).toBe(0);
  expect(plate.positions[4]).toBeCloseTo(SHIP_GUN_FOOT_M + 0.5);
});
