import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { machineryMotion, playback } from "../orbital-motion";
import { bindCabinBounce, type CabinBounce } from "./orbital-bounce";
import { InstrumentMotion } from "./orbital-instrument-motion";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { createStaticMaterialFreeze } from "../static-material-freeze";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { shipSystems, type ShipSystems } from "./orbital-systems";

let engine: NullEngine;
afterEach(() => engine.dispose());
const full = {
  corePowered: true,
  generationW: 100,
  energyJ: 100,
  brownout: false,
};
const ship: ShipSystems = {
  shipId: "wren",
  revision: 1n,
  power: full,
  damage: [],
};
const damage = (hp: number, revision: bigint): ShipSystems => ({
  ...ship,
  damage: [{ id: "reactor", maxHp: 100, hp, revision }],
});

function setup() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("wren", scene);
  const controls = playback();
  function fixture(name: string, authored = true) {
    const mesh = new Mesh(name, scene);
    mesh.parent = root;
    mesh.metadata = { authoredStudy: authored };
    const material = new PBRMaterial(name, scene);
    material.emissiveIntensity = 3;
    mesh.material = material;
    return material;
  }
  const lamp = new PointLight("wren:room-light:bridge", Vector3.Zero(), scene);
  lamp.intensity = 2;
  lamp.parent = root;
  const remote = new PointLight(
    "wren:room-light:bridge",
    Vector3.Zero(),
    scene,
  );
  const shared = fixture("emit_a", false),
    glass = fixture("glass_canopy"),
    strip = fixture("emit_a@low"),
    screen = fixture("scr_blue@mid"),
    core = fixture("core.0");
  const pool = new StandardMaterial("floor spill", scene);
  pool.metadata = { orbitalPool: true };
  pool.alpha = 0.26;
  for (const name of ["front", "aft"]) {
    const tile = new Mesh(name, scene);
    tile.parent = root;
    tile.material = pool;
  }
  const motion = machineryMotion(root.getChildMeshes(), controls)!;
  const update = shipSystems(root, controls);
  return {
    scene,
    controls,
    pool,
    lamp,
    remote,
    shared,
    strip,
    screen,
    glass,
    core,
    motion,
    update,
  };
}

it("dips once on fresh HP loss, ignores repairs, repeated rows and damage already present on entry", () => {
  const { update, strip, lamp, controls } = setup();
  update(damage(90, 2n), 0, false);
  expect(strip.emissiveIntensity).toBe(3);
  expect(update(damage(90, 2n), 10, false)).toBe(false);
  update(damage(80, 3n), 30, false);
  expect(lamp.intensity).toBeCloseTo(2 * 0.68);
  expect(controls.display).toBeCloseTo(0.68);
  update(damage(70, 4n), 300, false);
  expect(lamp.intensity).toBeCloseTo(2 * 0.92);
  update(damage(60, 5n), 600, false);
  expect(strip.emissiveIntensity).toBe(3);
  expect(update(damage(100, 6n), 1500, false)).toBe(false);
  expect(update(damage(100, 6n), 1700, false)).toBe(false);
  update({ ...damage(42, 1n), shipId: "visitor" }, 2000, false);
  expect(controls.display).toBe(1);
});

it("detects the first damaged mount while respecting revocation and reduced motion", () => {
  const { update, controls } = setup();
  update(ship, 0, false);
  update(damage(80, 1n), 20, false);
  expect(controls.display).toBeLessThan(1);
  update(damage(75, 2n), 30, true);
  expect(controls.paused).toBe(true);
  expect(controls.display).toBe(1);
  update(damage(70, 3n), 3000, true);
  update(damage(70, 3n), 3010, false);
  expect(controls.display).toBe(1);
  update(undefined, 3020, false);
  update(damage(40, 4n), 3030, false);
  update({ ...damage(20, 5n), revision: 2n }, 3050, false);
  expect(controls.display).toBe(1);
});

it("holds through solver dropouts, dims only this view, and distinguishes core failure from exhausted power", () => {
  const {
    update,
    controls,
    pool,
    lamp,
    remote,
    shared,
    glass,
    strip,
    screen,
    motion,
    core,
  } = setup();
  update(ship, 0, true);
  motion(0.1);
  const nominal = core.emissiveIntensity;
  update({ ...ship, power: { ...full, brownout: true } }, 10, true);
  motion(0.1);
  expect(core.emissiveIntensity).toBeCloseTo(nominal * 0.44);
  expect(strip.emissiveIntensity).toBeCloseTo(3 * 0.44);
  expect(lamp.intensity).toBeCloseTo(2 * 0.44);
  expect(pool.alpha).toBeCloseTo(0.26 * 0.44);
  expect(update({ ...ship, power: undefined }, 900, true)).toBe(false);
  update({ ...ship, power: { ...full, corePowered: false } }, 1000, true);
  expect(screen.emissiveIntensity).toBe(0);
  expect(controls.state).toBe("running");
  update(
    {
      ...ship,
      power: { ...full, corePowered: false, generationW: 0, energyJ: 0 },
    },
    1100,
    true,
  );
  motion(0.1);
  expect(core.emissiveIntensity).toBe(0);
  expect(controls.state).toBe("off");
  expect(pool.alpha).toBe(0);
  expect(strip.emissiveIntensity).toBe(0);
  expect(lamp.intensity).toBeGreaterThan(0);
  expect(lamp.intensity).toBeLessThan(0.2);
  expect(shared.emissiveIntensity).toBe(3);
  expect(glass.emissiveIntensity).toBe(3);
  expect(remote.intensity).toBe(1);
  update(ship, 1200, true);
  expect(controls.state).toBe("off");
  update(ship, 1600, true);
  motion(0.1);
  expect(screen.emissiveIntensity).toBe(3);
  expect(screen.albedoColor.r).toBe(1);
  expect(pool.alpha).toBe(0.26);
  expect(strip.emissiveIntensity).toBe(3);
  expect(lamp.intensity).toBe(2);
  expect(core.emissiveIntensity).toBeCloseTo(nominal);
});

it("passes brownout and recovery to the animated instrument uniform without advancing a paused dial", () => {
  const { scene, controls, update } = setup();
  const display = new InstrumentMotion(
    new StandardMaterial("batch", scene, true),
  );
  const buffer = new UniformBuffer(engine);
  const write = vi.spyOn(buffer, "updateFloat2").mockImplementation(() => {});
  function draw() {
    display.advance(0.05, controls);
    display.bindForSubMesh(buffer);
    const [, phase, power] = write.mock.calls.at(-1)!;
    return [phase, power];
  }
  const [start] = draw();
  update({ ...ship, power: { ...full, brownout: true } }, 0, true);
  expect(draw()).toEqual([start, 0.44]);
  update({ ...ship, power: { ...full, corePowered: false } }, 100, true);
  expect(draw()).toEqual([start, 0]);
  update(ship, 800, false);
  expect(draw()[0]).toBeGreaterThan(start);
  buffer.dispose();
});

it("separates lamp and display power in the shared cabin shader", () => {
  const { scene, controls, update } = setup();
  const mat = new PBRMaterial("wall", scene);
  const mesh = new Mesh("panel", scene);
  bindCabinBounce(mesh, mat, controls, [1, 0.5, 0], [0, 0.5, 1]);
  const plugin = mat.pluginManager!.getPlugin("CabinBounce") as CabinBounce;
  const buffer = new UniformBuffer(engine);
  const tint = vi.spyOn(buffer, "updateFloat3").mockImplementation(() => {});
  const display = vi.spyOn(buffer, "updateFloat").mockImplementation(() => {});
  update(ship, 0, false);
  update({ ...ship, power: { ...full, corePowered: false } }, 100, false);
  plugin.bindForSubMesh(buffer);
  expect(tint).toHaveBeenCalledWith("cabinWarm", 0.44, 0.22, 0);
  expect(display).toHaveBeenLastCalledWith("cabinDisplay", 0);
  update(
    {
      ...ship,
      power: { ...full, corePowered: false, energyJ: 0, generationW: 0 },
    },
    120,
    false,
  );
  plugin.bindForSubMesh(buffer);
  expect(tint).toHaveBeenLastCalledWith("cabinCool", 0, 0, 0);
  update(ship, 800, false);
  plugin.bindForSubMesh(buffer);
  expect(tint).toHaveBeenLastCalledWith("cabinCool", 0, 0.5, 1);
  expect(display).toHaveBeenLastCalledWith("cabinDisplay", 1);
  buffer.dispose();
});

it("binds owner damage by placed object and clears it on access loss", () => {
  const { controls, update } = setup();
  const row = {
    id: "opaque",
    objectId: "mount:a",
    hp: 0,
    maxHp: 70,
    revision: 1n,
  };
  update({ ...ship, damage: [row] }, 0, false);
  expect(controls.mountFaults?.get("mount:a")).toBe("off");
  update({ ...ship, damage: [{ ...row, hp: 30, revision: 2n }] }, 100, false);
  expect(controls.mountFaults?.get("mount:a")).toBe("damaged");
  update({ ...ship, damage: undefined }, 200, false);
  expect(controls.mountFaults?.size).toBe(0);
});

it("normalises delivered watts against installed rating and keeps battery-backed lights alive", () => {
  const { scene, controls } = setup();
  const apply = shipSystems(new TransformNode("test", scene), controls, 400);
  const sample = (generationW: number) =>
    apply({ ...ship, power: { ...full, generationW } }, 0, false);
  sample(100);
  expect(controls.load).toBe(0.25);
  sample(300);
  expect(controls.load).toBe(0.75);
  apply({ ...ship, power: undefined }, 1, false);
  expect(controls.load).toBe(0.75);
  sample(500);
  expect(controls.load).toBe(1);
  sample(0);
  expect(controls.generating).toBe(false);
  expect(controls.state).toBe("running");
  apply(undefined, 2, false);
  expect(controls.load).toBeUndefined();
});

it("allows steady-state emitters and screens to freeze and unfreezes them before power transitions", () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("wren-freeze", scene);
  const controls = playback();
  const makeBox = (name: string) => {
    const mesh = CreateBox(name, {}, scene);
    mesh.parent = root;
    mesh.metadata = { authoredStudy: true, role: "equipment" };
    const material = new PBRMaterial(name, scene);
    material.emissiveIntensity = 3;
    mesh.material = material;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
    return { mesh, material };
  };
  const strip = makeBox("emit_a@low");
  const screen = makeBox("scr_blue@mid");
  const core = makeBox("core.0");
  const update = shipSystems(root, controls);
  const freeze = createStaticMaterialFreeze(scene);
  const boxes = [strip, screen, core];
  const tick = () => {
    // NullEngine does not compile shaders; model completed define processing.
    for (const box of boxes) {
      const defines = box.mesh.subMeshes[0]._drawWrapper.defines;
      if (defines && typeof defines !== "string") defines.markAsProcessed();
    }
    freeze.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  try {
    update(ship, 0, true);
    tick();
    expect(strip.material.isFrozen).toBe(true);
    expect(screen.material.isFrozen).toBe(true);
    // Continuously animated reactor core stays live.
    expect(core.material.isFrozen).toBe(false);
    // Brownout cleanly unfreezes emitters before mutating emissiveIntensity.
    update({ ...ship, power: { ...full, brownout: true } }, 10, true);
    expect(strip.material.isFrozen).toBe(false);
    expect(screen.material.isFrozen).toBe(false);
    expect(strip.material.emissiveIntensity).toBeCloseTo(3 * 0.44);
    // Once steady again, emitters re-freeze automatically.
    tick();
    expect(strip.material.isFrozen).toBe(true);
    expect(screen.material.isFrozen).toBe(true);
  } finally {
    freeze.dispose();
    for (const box of boxes) box.mesh.subMeshes[0].setEffect(null);
  }
});

it("freezes CabinBounce materials in steady state and still updates uniforms on power or dark changes", () => {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const root = new TransformNode("cabin-freeze", scene);
  const controls = playback();
  const mesh = CreateBox("deck", {}, scene);
  mesh.parent = root;
  mesh.metadata = { authoredStudy: true, role: "floor" };
  const mat = new PBRMaterial("deck", scene);
  mesh.material = mat;
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  bindCabinBounce(mesh, mat, controls, [1, 0.5, 0], [0, 0.5, 1]);
  const plugin = mat.pluginManager!.getPlugin("CabinBounce") as CabinBounce;
  const freeze = createStaticMaterialFreeze(scene);
  const buffer = new UniformBuffer(engine);
  Object.defineProperty(buffer, "useUbo", { value: true, configurable: true });
  Object.defineProperty(buffer, "isSync", { value: true, configurable: true });
  const f1 = vi.spyOn(buffer, "updateFloat").mockImplementation(() => {});
  const f3 = vi.spyOn(buffer, "updateFloat3").mockImplementation(() => {});
  try {
    freeze.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(mat.isFrozen).toBe(true);
    plugin.hardBindForSubMesh(buffer);
    expect(f1).toHaveBeenCalledTimes(2);
    expect(f3).toHaveBeenCalledTimes(2);
    // Steady frame: no redundant UBO writes while synced.
    f1.mockClear();
    f3.mockClear();
    plugin.hardBindForSubMesh(buffer);
    expect(f1).not.toHaveBeenCalled();
    expect(f3).not.toHaveBeenCalled();
    // Power change while frozen immediately writes updated uniforms.
    controls.supply = 0.44;
    controls.display = 0;
    plugin.hardBindForSubMesh(buffer);
    expect(f3).toHaveBeenCalledWith("cabinWarm", 0.44, 0.22, 0);
    expect(f1).toHaveBeenLastCalledWith("cabinDisplay", 0);
  } finally {
    buffer.dispose();
    freeze.dispose();
    mesh.subMeshes[0].setEffect(null);
  }
});

it("runs dark in 0.6 s: lamps outside go out, rooms turn low blue, and all comes back", () => {
  const { controls, strip, screen, lamp, remote, shared, pool } = setup();
  const bar = new PBRMaterial("emit_b", strip.getScene());
  const mesh = new Mesh("bar", strip.getScene());
  bar.emissiveColor.set(1, 0.6, 0.2);
  bar.emissiveIntensity = 2;
  mesh.metadata = { authoredStudy: true };
  mesh.material = bar;
  mesh.parent = lamp.parent;
  const systems = shipSystems(lamp.parent as TransformNode, controls);
  const dark = { ...ship, dark: true };
  systems(ship, 0, false, false);
  systems(dark, 300, false, false);
  expect(controls.dark).toBeCloseTo(0.5);
  expect(strip.emissiveIntensity).toBeCloseTo(1.5);
  systems(dark, 700, false, false);
  expect(controls.dark).toBe(1);
  expect(strip.emissiveIntensity).toBe(0);
  expect(systems(dark, 800, false, false)).toBe(false);
  // The same lamps seen from inside.
  expect(systems(dark, 900, false, true)).toBe(true);
  expect(strip.emissiveIntensity).toBeCloseTo(0.3);
  expect(bar.emissiveIntensity).toBeCloseTo(0.9);
  expect(bar.emissiveColor.b).toBeGreaterThan(bar.emissiveColor.r * 10);
  expect(screen.emissiveIntensity).toBeGreaterThan(1);
  expect(lamp.intensity).toBeCloseTo(0.6);
  expect(remote.intensity).toBe(1);
  expect(shared.emissiveIntensity).toBe(3);
  systems(ship, 1500, false, true);
  expect(controls.dark).toBe(0);
  expect(strip.emissiveIntensity).toBe(3);
  expect(bar.emissiveColor.asArray()).toEqual([1, 0.6, 0.2]);
  expect(lamp.intensity).toBe(2);
  expect(pool.alpha).toBe(0.26);
});

it("puts out this ship's own hull lamps, not those of another ship with the same paint", () => {
  const { controls, scene, lamp } = setup();
  const paint = new PBRMaterial("prefab-federation-emit_a", scene);
  paint.emissiveIntensity = 1.2;
  paint.albedoColor.set(0.4, 0.6, 1);
  const hull = new Mesh("wren:batch:flight|lamps", scene),
    other = new Mesh("heron:batch:flight|lamps", scene),
    door = new Mesh("prefab-doors:wren", scene);
  hull.parent = door.parent = lamp.parent;
  for (const mesh of [hull, other, door]) mesh.material = paint;
  const systems = shipSystems(lamp.parent as TransformNode, controls);
  systems(ship, 0, true, false);
  expect(hull.material).toBe(paint);
  systems({ ...ship, dark: true }, 16, true, false);
  const own = hull.material as PBRMaterial;
  expect(own.emissiveIntensity).toBe(0);
  expect(own.albedoColor.b).toBeCloseTo(0.12);
  expect(paint.emissiveIntensity).toBe(1.2);
  expect(door.material).toBe(paint);
  systems(ship, 32, true, false);
  expect(own.emissiveIntensity).toBe(1.2);
  expect(own.albedoColor.b).toBe(1);
});

it("keeps the warning light of a room without air, and has no fade with reduced motion", () => {
  const { update, controls } = setup();
  update(ship, 0, true);
  update({ ...ship, dark: true }, 16, true);
  expect(controls.darkRooms).toBe(1);
  update({ ...ship, dark: true, pressureWarnings: ["bridge"] }, 32, true);
  expect(controls.dark).toBe(1);
  expect(controls.darkRooms).toBe(0);
});
