import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  defineLegend,
  flightSeconds,
  WEAPON_FEEL_IDS,
  weaponFeel,
} from "@sidereal/content/weapon-feel";
import { createLocalLightBudget } from "../local-light-budget";
import type { WeaponEvent } from "../weapon-events";
import { createCameraKick, MAX_KICK_M } from "./camera-kick";
import { createImpulse } from "./impulse";
import { createItemLight } from "./item-light";
import { createFeelPlayer, FEEL_CAPS, type FeelShot } from "./player";
import { createWeaponRecoil } from "./recoil";
import { weaponFeelSettings } from "./settings";

let engine: NullEngine, scene: Scene, ship: TransformNode;
let delta = 1000 / 60;
beforeEach(() => {
  delta = 1000 / 60;
  engine = new NullEngine();
  vi.spyOn(engine, "getDeltaTime").mockImplementation(() => delta);
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  ship = new TransformNode("ship", scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
const tick = (frames = 1) => {
  for (let i = 0; i < frames; i++)
    scene.onBeforeRenderObservable.notifyObservers(scene);
};
const shot = (id: string, over: Partial<FeelShot> = {}): FeelShot => ({
  feel: weaponFeel(id),
  shooterId: "a",
  muzzle: {
    position: new Vector3(0, 1.3, 0),
    direction: new Vector3(0, 0, -1),
  },
  rays: [{ end: new Vector3(0, 1.2, -6), struck: true, deckY: 0 }],
  ...over,
});
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
};

describe("pooling and caps", () => {
  it("massed fire in every profile never passes the caps or creates a scene object", () => {
    const player = createFeelPlayer(scene, ship);
    player.shot(shot("ballistic.smg"));
    tick();
    const before = {
      meshes: scene.meshes.length,
      materials: scene.materials.length,
      textures: scene.textures.length,
      geometries: scene.geometries.length,
    };
    expect(player.meshes).toHaveLength(2);
    for (let f = 0; f < 240; f++) {
      for (let who = 0; who < 6; who++)
        player.shot(
          shot(WEAPON_FEEL_IDS[(f + who) % WEAPON_FEEL_IDS.length], {
            shooterId: `crew-${who}`,
            rays: Array.from({ length: 8 }, (_, i) => ({
              end: new Vector3(i, 1, -9),
              struck: true,
              deckY: 0,
            })),
          }),
        );
      tick();
      const s = player.stats();
      expect(s.core).toBeLessThanOrEqual(FEEL_CAPS.core);
      expect(s.ambient).toBeLessThanOrEqual(FEEL_CAPS.ambient);
      expect(s.solids).toBeLessThanOrEqual(FEEL_CAPS.solids);
      expect(s.rounds).toBeLessThanOrEqual(FEEL_CAPS.rounds);
    }
    expect({
      meshes: scene.meshes.length,
      materials: scene.materials.length,
      textures: scene.textures.length,
      geometries: scene.geometries.length,
    }).toEqual(before);
    expect(scene.lights).toHaveLength(0);
    // Massed fire turns itself down rather than whiting out.
    expect(player.stats().exposure).toBeLessThan(1);
    // Everything ends: nothing is drawn once the last mark has faded.
    tick(400);
    expect(player.stats()).toMatchObject({
      core: 0,
      ambient: 0,
      solids: 0,
      rounds: 0,
      drawn: { soft: 0, solid: 0 },
    });
  });

  it("offers at most two pools of light to the shared budget, and obeys it", () => {
    const player = createFeelPlayer(scene, ship);
    const budget = createLocalLightBudget();
    const soft = () => player.stats().drawn.soft;
    for (let i = 0; i < 6; i++)
      player.shot(shot("laser.assault-rifle", { shooterId: `crew-${i}` }));
    tick();
    const sources = player.getLocalLightSources();
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.length).toBeLessThanOrEqual(2);
    budget.update(sources, { focus: Vector3.Zero() });
    tick();
    const lit = soft();
    budget.setLimit(0);
    budget.update(player.getLocalLightSources(), { focus: Vector3.Zero() });
    tick();
    expect(soft()).toBeLessThan(lit);
    budget.dispose();
  });
});

describe("disposal", () => {
  it.each(["player", "parent", "scene"])(
    "%s teardown mid-burst leaves nothing",
    (how) => {
      const player = createFeelPlayer(scene, ship);
      const heard: WeaponEvent[] = [];
      player.onEvent((e) => heard.push(e));
      player.shot(shot("plasma.sniper-rifle"));
      player.shot(shot("ballistic.sniper-rifle"));
      tick();
      const count = heard.length;
      if (how === "player") player.dispose();
      else if (how === "parent") ship.dispose();
      else scene.dispose();
      if (how !== "scene") {
        expect(scene.meshes).toHaveLength(0);
        expect(scene.materials).toHaveLength(0);
        tick(60);
      }
      player.shot(shot("ballistic.smg"));
      player.dispose();
      expect(heard).toHaveLength(count);
      expect(player.getLocalLightSources()).toEqual([]);
    },
  );
});

describe("reduced settings", () => {
  const busiest = (set: (s: ReturnType<typeof weaponFeelSettings>) => void) => {
    const local = new Scene(engine);
    set(weaponFeelSettings(local));
    const player = createFeelPlayer(local, new TransformNode("s", local));
    let core = 0,
      ambient = 0,
      solids = 0;
    for (let i = 0; i < 90; i++) {
      for (let who = 0; who < 6; who++)
        player.shot(shot("ballistic.smg", { shooterId: `${who}` }));
      local.onBeforeRenderObservable.notifyObservers(local);
      const s = player.stats();
      core = Math.max(core, s.core);
      ambient = Math.max(ambient, s.ambient);
      solids = Math.max(solids, s.solids);
    }
    local.dispose();
    return { core, ambient, solids };
  };
  it("reduced quality lowers every cap and still shows each shot", () => {
    const some = busiest((s) => (s.quality = "reduced"));
    expect(some.core).toBeLessThanOrEqual(FEEL_CAPS.reducedCore);
    expect(some.ambient).toBeLessThanOrEqual(FEEL_CAPS.reducedAmbient);
    expect(some.solids).toBeLessThanOrEqual(FEEL_CAPS.reducedSolids);
    expect(some.core).toBeGreaterThan(0);
  });
  it("reduced motion drops hanging smoke but keeps flash, round and impact", () => {
    const calm = busiest((s) => (s.reducedMotion = true));
    expect(calm.ambient).toBe(0);
    expect(calm.core).toBeGreaterThan(0);
  });
});

describe("the server's result", () => {
  it("shows exactly the given ends, writes nothing back, and arrives inside the cap", () => {
    for (const id of WEAPON_FEEL_IDS) {
      const local = createFeelPlayer(scene, ship);
      const heard: WeaponEvent[] = [];
      local.onEvent((e) => heard.push(e));
      const end = new Vector3(2, 1.1, -7);
      const input = shot(id, { rays: [{ end, struck: true, deckY: 0 }] });
      deepFreeze(input.rays);
      deepFreeze(input.feel);
      const copy = end.clone();
      delta = 5;
      local.shot(input);
      const flight = flightSeconds(
        input.feel.projectile,
        Vector3.Distance(input.muzzle.position, end),
      );
      // One frame of launch, the flight, and one frame of rounding.
      const allowed =
        input.feel.projectile.kind === "beam"
          ? 0
          : Math.ceil(flight / 0.005) + 2;
      for (let i = 0; i < allowed; i++) tick();
      const impact = heard.find((e) => e.kind === "impact");
      expect(impact, id).toBeDefined();
      expect([impact!.x, impact!.y]).toEqual([2, 7]);
      expect(heard[0]).toMatchObject({ kind: "shot", endX: 2, endY: 7 });
      expect(end.equals(copy)).toBe(true);
      local.dispose();
    }
  });

  it("a missed ray has no impact, and pellets speak once", () => {
    const player = createFeelPlayer(scene, ship);
    const heard: string[] = [];
    player.onEvent((e) => heard.push(e.kind));
    player.shot(
      shot("ballistic.smg", {
        rays: [{ end: new Vector3(0, 1, -9), struck: false }],
      }),
    );
    tick(20);
    expect(heard).not.toContain("impact");
    player.shot(
      shot("ballistic.shotgun", {
        rays: [-1, 0, 1].map((x) => ({
          end: new Vector3(x, 1, -5),
          struck: true,
        })),
      }),
    );
    tick(20);
    expect(heard.filter((k) => k === "impact")).toHaveLength(1);
    expect(heard.filter((k) => k === "shot")).toHaveLength(2);
  });

  it("casings land once and settle on the deck; energy weapons vent instead", () => {
    const player = createFeelPlayer(scene, ship);
    const heard: WeaponEvent[] = [];
    player.onEvent((e) => heard.push(e));
    player.shot(shot("ballistic.pistol"));
    tick(110);
    expect(heard.filter((e) => e.kind === "eject")).toMatchObject([
      { vent: false },
    ]);
    expect(heard.filter((e) => e.kind === "casing")).toHaveLength(1);
    heard.length = 0;
    player.shot(shot("plasma.pistol"));
    tick(60);
    expect(heard.filter((e) => e.kind === "eject")).toMatchObject([
      { vent: true },
    ]);
    expect(heard.map((e) => e.kind)).toContain("charge");
    expect(heard.map((e) => e.kind)).not.toContain("casing");
  });

  it("a broken listener stops neither the effects nor other listeners", () => {
    const player = createFeelPlayer(scene, ship);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const good = vi.fn();
    player.onEvent(() => {
      throw Error("sound failed");
    });
    player.onEvent(good);
    player.shot(shot("ballistic.pistol"));
    tick(2);
    expect(good).toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    expect(player.stats().core).toBeGreaterThan(0);
  });
});

describe("recoil", () => {
  function rig() {
    const joints = new Map<string, TransformNode>();
    const joint = (name: string, parent: string | null, at: number[]) => {
      const node = new TransformNode(name, scene);
      node.parent = parent ? joints.get(parent)! : ship;
      node.position = Vector3.FromArray(at);
      node.rotationQuaternion = Quaternion.Identity();
      joints.set(name, node);
    };
    joint("root", null, [0, 0, 0]);
    joint("pelvis", "root", [0, 0.9, 0]);
    joint("chest", "pelvis", [0, 0.35, 0]);
    joint("neck", "chest", [0, 0.2, 0]);
    for (const [s, x] of [
      ["R", 1],
      ["L", -1],
    ] as const) {
      joint(`shoulder.${s}`, "chest", [0.1 * x, 0.12, 0]);
      joint(`upper_arm.${s}`, `shoulder.${s}`, [0.08 * x, 0, 0]);
      joint(`forearm.${s}`, `upper_arm.${s}`, [0, -0.16, -0.14]);
      joint(`hand.${s}`, `forearm.${s}`, [0, 0.06, -0.2]);
      joint(`prop.${s}`, `hand.${s}`, [0, 0, -0.05]);
      joint(`thigh.${s}`, "pelvis", [0.1 * x, 0, 0]);
      joint(`shin.${s}`, `thigh.${s}`, [0, -0.45, 0]);
      joint(`foot.${s}`, `shin.${s}`, [0, -0.45, 0]);
    }
    return joints;
  }
  const frame = () => {
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
    scene.onAfterAnimationsObservable.notifyObservers(scene);
  };
  const pose = (joints: Map<string, TransformNode>) =>
    new Map(
      [...joints].map(([name, n]) => [
        name,
        [...n.computeWorldMatrix(true).asArray()],
      ]),
    );
  const same = (a: number[], b: number[]) =>
    a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

  it("moves the weapon, never the legs or pelvis, and comes back exactly", () => {
    const joints = rig();
    const recoil = createWeaponRecoil(scene, { joints });
    const rest = pose(joints);
    recoil.kick(weaponFeel("ballistic.sniper-rifle").recoil);
    let furthest = 0;
    for (let i = 0; i < 30; i++) {
      frame();
      const now = pose(joints);
      for (const name of [
        "root",
        "pelvis",
        ...["thigh", "shin", "foot"].flatMap((n) => [`${n}.L`, `${n}.R`]),
      ])
        expect(same(now.get(name)!, rest.get(name)!), name).toBe(true);
      const at = Matrix.FromArray(now.get("prop.R")!).getTranslation();
      const from = Matrix.FromArray(rest.get("prop.R")!).getTranslation();
      furthest = Math.max(furthest, Vector3.Distance(at, from));
    }
    expect(furthest).toBeGreaterThan(0.03);
    expect(furthest).toBeLessThan(0.25);
    for (let i = 0; i < 240; i++) frame();
    const after = pose(joints);
    for (const [name, m] of rest)
      expect(same(after.get(name)!, m), name).toBe(true);
    // At rest it writes nothing at all.
    const kept = [...joints.values()].map((n) => n.rotationQuaternion);
    frame();
    expect([...joints.values()].map((n) => n.rotationQuaternion)).toEqual(kept);
    recoil.dispose();
  });

  it("puts the pose back when dropped mid-kick, and stays small under sustained fire", () => {
    const joints = rig();
    const recoil = createWeaponRecoil(scene, { joints });
    const rest = pose(joints);
    const { recoil: smg } = weaponFeel("ballistic.smg");
    let most = 0;
    for (let i = 0; i < 180; i++) {
      if (i % 5 === 0) recoil.kick(smg);
      frame();
      most = Math.max(most, recoil.travel);
    }
    expect(most).toBeLessThan(smg.backM * smg.buildUp * 1.3);
    recoil.dispose();
    const after = pose(joints);
    for (const [name, m] of rest)
      expect(same(after.get(name)!, m), name).toBe(true);
  });

  it("an impulse peaks at its size and returns at any frame rate", () => {
    for (const dt of [1 / 240, 1 / 60, 1 / 15]) {
      const push = createImpulse();
      push.push(1, 0.012, 0.1);
      let peak = 0;
      for (let t = 0; t < 2; t += dt) {
        const v = push.step(dt);
        expect(v).toBeGreaterThanOrEqual(0);
        peak = Math.max(peak, v);
      }
      expect(peak).toBeLessThanOrEqual(1.0001);
      expect(push.value).toBeLessThan(1e-4);
    }
  });

  it("the camera nudge is bounded and always ends", () => {
    const kick = createCameraKick();
    const out = new Vector3();
    for (let i = 0; i < 200; i++) {
      kick.push(weaponFeel("ballistic.sniper-rifle").kick, Vector3.Forward());
      kick.step(1 / 60, out);
      expect(out.length()).toBeLessThanOrEqual(MAX_KICK_M + 1e-9);
    }
    let live = true;
    for (let i = 0; i < 300; i++) live = kick.step(1 / 60, out);
    expect(live).toBe(false);
  });
});

describe("item light", () => {
  it("plays shot and idle keys on glow slots only, then restores the authored value", () => {
    const item = new TransformNode("item", scene);
    const lamp = (name: string) => {
      const mesh = CreateBox(name, {}, scene);
      const material = new PBRMaterial(name, scene);
      material.emissiveColor = Color3.White();
      material.emissiveIntensity = 2;
      mesh.material = material;
      mesh.parent = item;
      return material;
    };
    const coil = lamp("slot:emit_b"),
      shell = lamp("slot:suit_primary");
    const light = createItemLight(scene, () => item);
    light.shot(weaponFeel("plasma.pistol"));
    tick();
    expect(coil.emissiveIntensity).toBeGreaterThan(3);
    expect(shell.emissiveIntensity).toBe(2);
    tick(300);
    expect(coil.emissiveIntensity).toBeCloseTo(2);
    light.use(
      defineLegend("legend.test", {
        base: "laser.pistol",
        over: {
          light: {
            idle: [
              [0, 0.5],
              [0.5, 1.5],
              [1, 0.5],
            ],
          },
        },
      }),
    );
    const seen = new Set<number>();
    for (let i = 0; i < 60; i++) {
      tick();
      seen.add(Math.round(coil.emissiveIntensity * 100));
    }
    expect(seen.size).toBeGreaterThan(20);
    light.dispose();
    expect(coil.emissiveIntensity).toBeCloseTo(2);
  });
});
