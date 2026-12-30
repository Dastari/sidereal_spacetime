import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { PrepareDefinesForLights } from "@babylonjs/core/Materials/materialHelper.functions";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FromHalfFloat } from "@babylonjs/core/Misc/textureTools";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { applySurfaceFinish, refreshMoldedFinishes } from "../molded-plastic";
import type { Playback } from "../orbital-motion";
import { inHelmBatch } from "../prefab-ship/helm-detail-batches";
import { storeLights } from "../prefab-ship/store-lights";
import { setHiddenByRoom } from "../ship-glow-occluders";
import { joinLamps } from "./lamp-batch";
import { ShipSurfaces } from "./ship-surfaces";
import { LAMP_ROW } from "./surface-code";
import { surfaceSystem } from "./surface-system";

let engine: NullEngine, scene: Scene, room: TransformNode, ship: ShipSurfaces;
beforeEach(() => {
  engine = new NullEngine();
  Object.assign(engine.getCaps(), {
    textureHalfFloat: true,
    texture2DArrayMaxLayerCount: 256,
  });
  // This engine has no pictures with layers.
  vi.spyOn(engine, "createRawTexture2DArray").mockImplementation((_, w, h) =>
    engine.createRawTexture(null, w, h, 5, false, false, 1),
  );
  scene = new Scene(engine);
  room = new TransformNode("room", scene);
  const system = surfaceSystem(scene, "low", () => new Promise(() => {}), true);
  ship = ShipSurfaces.open(system, { of: () => undefined })!;
});
afterEach(() => engine.dispose());

/** One triangle for each object, half a metre above each other. */
function lamp(name: string, objects: string[], glow: number[], more = {}) {
  const data = new VertexData(),
    mesh = new Mesh(name, scene),
    material = new PBRMaterial(name, scene);
  data.positions = objects.flatMap((_, i) => {
    const y = i / 2;
    return [0, y, 0, 0.1, y, 0, 0, y, 0.1];
  });
  data.normals = objects.flatMap(() => [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  data.indices = objects.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]);
  data.applyToMesh(mesh);
  mesh.parent = room;
  applySurfaceFinish(material, "emissive");
  material.albedoColor.set(0.5, 0.25, 0.125);
  material.emissiveColor.fromArray(glow);
  material.emissiveIntensity = 2;
  mesh.material = material;
  mesh.metadata = {
    ...{ role: "equipment", ...more },
    authoredStudy: {
      placementRanges: objects.map((object, i) => ({
        ...{ object, piece: "p", role: "equipment" },
        ...{ indexStart: 3 * i, indexCount: 3 },
      })),
    },
  };
  return mesh;
}
/** The light that each triangle of the joined mesh gets from the palette. */
function shown(mesh: Mesh) {
  const keys = mesh.getVertexBuffer("surfaceKey")!.getBuffer() as unknown as {
      capacity: number;
    },
    raw = keysOf.get(mesh)!,
    halves = (ship.store as unknown as { halves: Uint16Array }).halves,
    width = ship.store.palette.getSize().width;
  expect(keys).toBeTruthy();
  return Array.from({ length: raw.length / 12 }, (_, i) => {
    const [row, low, high] = raw.subarray(i * 12);
    expect(row).toBe(LAMP_ROW);
    const at = (ship.paint * width + 256 + 2 * (low! + 256 * high!) + 1) * 4;
    return [...halves.subarray(at, at + 3)].map(
      (x) => Math.round(FromHalfFloat(x) * 100) / 100,
    );
  });
}
const keysOf = new WeakMap<Mesh, Uint8Array>();
function join(meshes: Mesh[], controls?: Partial<Playback>) {
  const put = vi.spyOn(Mesh.prototype, "setVerticesBuffer");
  const joined = joinLamps(ship, meshes, controls as Playback)!;
  put.mock.calls.forEach(([buffer], i) => {
    if (buffer.getKind() === "surfaceKey")
      keysOf.set(
        put.mock.contexts[i] as Mesh,
        (buffer as VertexBuffer).getData() as Uint8Array,
      );
  });
  put.mockRestore();
  return joined;
}
const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);

it("draws all lamps in one mesh, and a blinking lamp changes only its own 16 bytes", () => {
  const red = lamp("emit_a", ["prop:1"], [1, 0, 0]),
    blue = lamp("scr_blue", ["prop:2", "prop:3"], [0, 0.5, 1]),
    materials = scene.materials.length,
    { meshes } = join([red, blue]);
  expect(meshes).toHaveLength(1);
  expect(scene.materials).toHaveLength(materials + 1);
  expect([red.layerMask, blue.layerMask]).toEqual([0, 0]);
  // The glow is still made of them.
  expect([red, blue].every(inHelmBatch)).toBe(true);
  expect(shown(meshes[0]!)).toEqual([
    [2, 0, 0],
    [0, 1, 2],
    [0, 1, 2],
  ]);
  const sent = vi.spyOn(engine, "updateTextureData");
  frame();
  expect(sent).not.toHaveBeenCalled();
  (red.material as PBRMaterial).emissiveIntensity = 0.5;
  frame();
  expect(sent.mock.calls.map(([, , , , w, h]) => [w, h])).toEqual([[2, 1]]);
  expect(shown(meshes[0]!)[0]).toEqual([0.5, 0, 0]);
});

it("turns off only the lamps of a part that rests, and leaves out what was taken away", () => {
  const faults = new Map<string, "off">(),
    pumps = lamp("emit_g", ["mount:a", "propulsion:b"], [0, 1, 0]),
    winding = lamp("trace.0", ["mount:c"], [1, 1, 1], { instrumentLamp: true }),
    { meshes } = join([pumps, winding], { mountFaults: faults }),
    corners = () => {
      const i = meshes[0]!.getIndices()!;
      return [0, 3, 6].map((at) => new Set(i.slice(at, at + 3)).size);
    };
  // The instruments of a machine follow their own readings.
  faults.set("mount:b", "off").set("mount:c", "off");
  frame();
  expect(shown(meshes[0]!)).toEqual([
    [0, 2, 0],
    [0, 0, 0],
    [2, 2, 2],
  ]);
  faults.clear();
  winding.setEnabled(false);
  frame();
  expect(shown(meshes[0]!)[1]).toEqual([0, 2, 0]);
  expect(corners()).toEqual([3, 3, 1]);
  winding.setEnabled(true);
  frame();
  expect(corners()).toEqual([3, 3, 3]);
  // Its room is not shown: the room cut does that in the joined mesh, and would lose its own list.
  const list = meshes[0]!.getIndices();
  winding.isVisible = false;
  setHiddenByRoom(winding, true);
  frame();
  expect(meshes[0]!.getIndices()).toBe(list);
  setHiddenByRoom(winding, false);
  frame();
  expect(corners()).toEqual([3, 3, 1]);
});

it("lights as many bars of a battery as it holds", () => {
  const charge = new Map([["mount:b", { level: 1, charging: false }]]),
    controls = { charge, state: "running" } as unknown as Playback,
    bars = lamp(
      "emit_g",
      ["mount:b", "mount:b", "mount:b", "mount:b"],
      [0, 1, 0],
      { chargeLamp: "mount:b" },
    );
  bars.metadata.authoredStudy.placementRanges.forEach(
    (r: { piece: string }) => (r.piece = "module.battery.md"),
  );
  const stores = storeLights([bars], controls)!;
  stores(0);
  const { meshes } = join(
      [bars, lamp("scr_x", ["prop:1"], [1, 1, 1])],
      controls,
    ),
    lit = () =>
      shown(meshes[0]!)
        .slice(0, 4)
        .map((rgb) => rgb.some((x) => x > 0));
  expect(lit()).toEqual([true, true, true, true]);
  charge.set("mount:b", { level: 0.5, charging: false });
  stores(0);
  frame();
  expect(lit()).toEqual([true, true, false, false]);
});

it("leaves alone what moves, what has a picture of its own and what has other light, and gives its places back", () => {
  const joint = lamp("emit_a", ["mount:a"], [1, 0, 0], {
      orbitalJoint: "fan0",
    }),
    drive = lamp("emit_b", ["mount:a"], [1, 0, 0], { driveSource: true }),
    shadowed = lamp("emit_c", ["mount:a"], [1, 0, 0]),
    plain = ["emit_g", "emit_w"].map((n) => lamp(n, ["mount:a"], [1, 0, 0]));
  shadowed.receiveShadows = true;
  const first = ship.lamp()!;
  ship.freeLamp(first);
  const joined = join([joint, drive, shadowed, ...plain]);
  expect([joint, drive, shadowed].some(inHelmBatch)).toBe(false);
  expect(plain.every(inHelmBatch)).toBe(true);
  expect(ship.lamp()).toBe(first + 2);
  joined.dispose();
  expect(ship.lamp()).toBe(first);
});

it("lets go of the material of a room that is built again, but not of one that others wear", () => {
  const glow = [1, 0, 0],
    build = () => {
      const joined = joinLamps(ship, [
        lamp("emit_a", ["prop:1"], glow),
        lamp("emit_b", ["prop:2"], glow),
      ])!;
      return { ...joined, material: joined.meshes[0]!.material };
    },
    worn = () => scene.materials.filter((m) => m.name === "surface:lamps");
  let old = build();
  for (let i = 0; i < 100; i++) {
    room = new TransformNode("room", scene);
    const next = build();
    old.dispose();
    old = next;
  }
  expect(worn()).toEqual([old.material]);
  const other = build();
  expect(other.material).toBe(old.material);
  old.dispose();
  expect(worn()).toEqual([other.material]);
  other.dispose();
  expect(worn()).toEqual([]);
});

it("has the same shader before and after the first glass, F3 and the end of a fire", () => {
  const plain = ship.material("hall", new PBRMaterial("like", scene)),
    { meshes } = join([
      lamp("emit_a", ["prop:1"], [1, 0, 0]),
      lamp("emit_b", ["prop:2"], [1, 0, 0]),
    ]),
    both = [plain, meshes[0]!.material as PBRMaterial],
    defines = both.map(() => new MaterialDefines()),
    names = () =>
      both.map((material, i) => {
        const its = defines[i]!;
        its.markAsLightDirty();
        PrepareDefinesForLights(scene, meshes[0]!, its, true);
        // As Babylon does before it asks the plugins.
        its.SPECULARAA = material.enableSpecularAntiAliasing;
        material
          .pluginManager!.getPlugin("Surface")!
          .prepareDefines(...[its, scene, meshes[0]!]);
        its.rebuild();
        return its.toString();
      });
  new HemisphericLight("sky", Vector3.Up(), scene);
  const fire = new PointLight("fire", Vector3.Zero(), scene);
  fire.falloffType = Light.FALLOFF_GLTF;
  fire.setEnabled(false);
  const before = names();
  expect(before[0]).toContain("LIGHTCOUNT 1");
  for (const on of [true, false]) {
    for (const m of both) m.enableSpecularAntiAliasing = on;
    expect(names()).toEqual(before);
  }
  refreshMoldedFinishes(scene);
  fire.setEnabled(true);
  expect(names()[0]).toContain("LIGHT_FALLOFF_GLTF1");
  fire.setEnabled(false);
  expect(names()).toEqual(before);
});

it("joins stationary lamp-only joints (coolant powerEdge, shieldLamp, scanBase) while keeping aiming projectors and moving joints separate", () => {
  const coolantEdge0 = lamp("emit_a", ["mount:coolant"], [0.2, 0.6, 1], {
      orbitalJoint: "powerEdge0",
      orbitalPiece: "module.coolant-pump.md",
    }),
    shieldLamp = lamp("emit_b", ["mount:shieldgen"], [1, 0.5, 0.1], {
      orbitalJoint: "shieldLamp",
      shieldLamp: true,
      orbitalPiece: "module.shield-generator.md",
    }),
    sensorBase = lamp("emit_a", ["mount:sensor"], [0.1, 0.9, 0.5], {
      orbitalJoint: "scanBase",
      sensorLamp: true,
      orbitalPiece: "module.sensor-dish.md",
    }),
    tractorAim = lamp("emit_a", ["mount:tractor"], [0.2, 0.8, 1], {
      orbitalJoint: "powerEdge0",
      orbitalPiece: "module.tractor-projector.sm",
    }),
    movingField = lamp("emit_a~field", ["mount:shieldgen"], [0.3, 0.7, 1], {
      orbitalJoint: "field",
      orbitalPiece: "module.shield-generator.md",
    }),
    faults = new Map<string, "off">([["mount:coolant", "off"]]);
  // Matches `authored-template-view.ts`, where `machineryMotion` attaches a pivot
  // and identity quaternion before `joinLamps` runs.
  for (const m of [coolantEdge0, shieldLamp, sensorBase]) {
    m.setPivotPoint(new Vector3(1, 2, 3));
    m.rotationQuaternion = Quaternion.Identity();
  }
  const joined = join(
    [coolantEdge0, shieldLamp, sensorBase, tractorAim, movingField],
    { mountFaults: faults },
  );
  expect([coolantEdge0, shieldLamp, sensorBase].every(inHelmBatch)).toBe(true);
  expect([tractorAim, movingField].some(inHelmBatch)).toBe(false);
  // Self-driven power/shield/sensor joints follow their controller's material state
  // rather than being overridden by RESTING when mountFaults marks the mount off.
  expect(shown(joined.meshes[0]!)[0]).toEqual([0.4, 1.2, 2]);
  const mat = coolantEdge0.material as PBRMaterial;
  mat.emissiveIntensity = 0.25;
  frame();
  expect(shown(joined.meshes[0]!)[0]).toEqual([0.05, 0.15, 0.25]);
  joined.dispose();
});
