import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  BATON,
  defineLegend,
  flightSeconds,
  swingFeel,
  WEAPON_FEEL_IDS,
  type HitMaterial,
  type WeaponFeel,
  weaponFeel,
} from "@sidereal/content/weapon-feel";
import { createLocalLightBudget } from "../local-light-budget";
import type { WeaponEvent } from "../weapon-events";
import { packDirection, Shape } from "./batch";
import { createCameraKick, MAX_KICK_M } from "./camera-kick";
import {
  createDroneHits,
  type DroneLoss,
  type SeenDrone,
} from "./drone-effects";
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

  it("gas leaves on both sides of any weapon that has vents or a cylinder", () => {
    const pieces = (flash: object, base = "plasma.pistol") => {
      const player = createFeelPlayer(scene, ship);
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      player.shot(
        shot(base, {
          feel: defineLegend("legend.x", { base, over: { flash } }),
        }),
      );
      const { core } = player.stats();
      player.dispose();
      return core;
    };
    const plain = pieces({ sideM: 0 });
    expect(pieces({ sideM: 0.3 })).toBe(plain + 2);
    expect(pieces({ sideM: 0, gap: { backM: 0.3, lengthM: 0.3 } })).toBe(
      plain + 2,
    );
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

describe("what a round hits", () => {
  const strike = (over: Partial<FeelShot["rays"][number]>) => {
    const player = createFeelPlayer(scene, ship);
    const heard: WeaponEvent[] = [];
    player.onEvent((e) => heard.push(e));
    player.shot(
      shot("ballistic.sniper-rifle", {
        rays: [
          { end: new Vector3(0, 1.2, -6), struck: true, deckY: 0, ...over },
        ],
      }),
    );
    tick(8);
    const at = player.stats();
    tick(60);
    // After a second only a mark is still there.
    const left = player.stats().core;
    player.dispose();
    return { ...at, left, impact: heard.find((e) => e.kind === "impact") };
  };
  it("sends the material's own sound", () => {
    const sound = (surface?: HitMaterial) => strike({ surface }).impact;
    expect(sound("glass")).toMatchObject({
      surface: "glass",
      material: "glass",
    });
    expect(sound("crate")).toMatchObject({
      surface: "metal",
      material: "crate",
    });
    expect(sound("soft")).toMatchObject({ surface: "soft" });
    expect(sound("armor")).toMatchObject({ surface: "armor" });
    expect(sound()).toMatchObject({ surface: "metal", material: undefined });
  });
  it("marks only what stays where it is, and knocks more off a crate than off a body", () => {
    expect(strike({ surface: "hull" }).left).toBe(1);
    expect(strike({ surface: "glass" }).left).toBe(1);
    for (const surface of ["door", "body", "soft", "drone"] as const)
      expect(strike({ surface }).left, surface).toBe(0);
    expect(strike({ surface: "crate" }).solids).toBeGreaterThan(
      strike({ surface: "body" }).solids,
    );
  });
});

describe("stun gun, baton and grenade", () => {
  const listen = () => {
    const player = createFeelPlayer(scene, ship);
    const heard: WeaponEvent[] = [];
    player.onEvent((e) => heard.push(e));
    return { player, heard, kinds: () => heard.map((e) => e.kind) };
  };
  const close = { ...shot("laser.pistol") };
  it("use the same two draws, tell what happened and end on their own", () => {
    const { player, heard, kinds } = listen();
    const meshes = scene.meshes.length;
    player.shock({ ...close, shooterId: "a" });
    expect(kinds()).toEqual(["shot", "impact"]);
    let x = 0;
    player.swing({
      ...close,
      shooterId: "a",
      muzzle: {
        ...close.muzzle,
        follow: () => ({
          position: new Vector3((x += 0.05), 1.2, 0),
          direction: new Vector3(0, 0, -1),
        }),
      },
    });
    tick(4);
    expect(player.stats().core).toBeGreaterThan(5);
    expect(kinds()).toEqual(["shot", "impact", "swing"]);
    tick(Math.ceil(BATON.contactS * 60) - 3);
    expect(kinds()).toEqual(["shot", "impact", "swing", "impact"]);
    player.stunned(() => Vector3.Zero());
    let flying: Vector3 | undefined = new Vector3(0, 1, 0);
    player.fuse("a", () => flying, 0);
    tick(20);
    flying = undefined;
    player.blast("a", new Vector3(0, 0.1, -4), 0, 3.5);
    expect(heard.at(-1)).toMatchObject({
      kind: "blast",
      radiusM: 3.5,
      profile: "close.grenade",
    });
    tick();
    expect(player.stats().core).toBeLessThanOrEqual(FEEL_CAPS.core);
    expect(player.stats().solids).toBeGreaterThan(4);
    expect(scene.meshes).toHaveLength(meshes);
    tick(600);
    expect(player.stats()).toMatchObject({ core: 0, ambient: 0, solids: 0 });
  });
  it("draws no piece before it has its place at the gun", () => {
    let nearest = Infinity;
    vi.spyOn(Buffer.prototype, "updateDirectly").mockImplementation(
      (data, _offset, count = 0) => {
        const d = data as Float32Array;
        // Only the soft pieces: 16 numbers each, place first.
        if (d.length < FEEL_CAPS.core * 16) return;
        for (let i = 0; i < count; i++)
          nearest = Math.min(nearest, Math.hypot(d[i * 16]!, d[i * 16 + 2]!));
      },
    );
    const { player } = listen();
    const far = {
      muzzle: {
        position: new Vector3(20, 1.3, 20),
        direction: new Vector3(0, 0, -1),
      },
      rays: [{ end: new Vector3(20, 1.2, 14), struck: true, deckY: 0 }],
    };
    player.shock({ ...far, shooterId: "a" });
    for (const id of WEAPON_FEEL_IDS) player.shot(shot(id, far));
    tick(40);
    expect(nearest).toBeGreaterThan(15);
    expect(nearest).toBeLessThan(40);
  });
  it("the blade lands when the baton does, in its own colour", () => {
    const { player, heard, kinds } = listen();
    const blade = swingFeel("legend-cb1-shearline")!;
    player.swing({ ...close, shooterId: "a" }, blade);
    tick(Math.ceil(BATON.contactS * 60) - 2);
    expect(kinds()).toEqual(["swing"]);
    tick(3);
    expect(heard.at(-1)).toMatchObject({ kind: "impact", profile: BATON.id });
    expect(blade.color).not.toBe(BATON.color);
  });
  it.each([
    [60, "baton"],
    [60, "legend-cb1-shearline"],
    [30, "legend-cb1-shearline"],
  ])(
    "a swing at %i frames a second leaves one smooth, tapering arc: %s",
    (rate, id) => {
      delta = 1000 / rate;
      const drawn: number[][][] = [];
      vi.spyOn(Buffer.prototype, "updateDirectly").mockImplementation(
        (data, _offset, count = 0) => {
          const d = data as Float32Array;
          if (d.length < FEEL_CAPS.core * 16) return;
          const rows = Array.from({ length: count }, (_, i) =>
            Array.from(d.subarray(i * 16, i * 16 + 16)),
          ).filter((r) => Math.floor(r[3]) === Shape.Ribbon);
          if (rows.length) drawn.push(rows);
        },
      );
      const { player } = listen();
      // Over the head and down in 0.15 s: most of a half circle in a handful of frames.
      let t = 0;
      const tip = () => {
        const angle = Math.min(1, t / 0.15) ** 2 * 2.6;
        return new Vector3(0, 1.2 + Math.cos(angle), -Math.sin(angle));
      };
      player.swing(
        {
          ...close,
          rays: [],
          muzzle: {
            ...close.muzzle,
            follow: () => {
              t += 1 / rate;
              return { position: tip(), direction: new Vector3(0, 0, -1) };
            },
          },
        },
        swingFeel(id)!,
      );
      tick(Math.round(0.15 * rate));
      const arc = drawn.at(-1)!;
      expect(arc.length).toBeGreaterThan(16);
      expect(arc.length).toBeLessThanOrEqual(64);
      const start = (r: number[]) => new Vector3(r[0], r[1], r[2]);
      const along = (r: number[]) => new Vector3(r[4], r[5], r[6]);
      for (let i = 1; i < arc.length; i++) {
        const [a, b] = [arc[i - 1], arc[i]];
        // Each piece starts where the last one ends, as wide, as strong and facing the same way.
        expect(Vector3.Distance(start(a).add(along(a)), start(b))).toBeLessThan(
          1e-4,
        );
        expect(b[13]).toBeCloseTo(a[12], 4);
        expect(b[7] * b[11]).toBeCloseTo(a[11], 4);
        expect(b[14]).toBe(a[15]);
        // No corner to be seen; the first joint is where the tail has faded away.
        expect(
          Vector3.Dot(along(a).normalize(), along(b).normalize()),
        ).toBeGreaterThan(Math.cos(i > 1 ? 0.1 : 0.2));
        expect(b[11]).toBeGreaterThan(a[11]);
      }
      expect(arc[0][12]).toBeLessThan(0.5 * Math.max(...arc.map((r) => r[12])));
      // It lies on the circle the tip took, also between the frames.
      for (const [x, y, z] of arc) {
        expect(x).toBeCloseTo(0);
        expect(Math.abs(Math.hypot(y - 1.2, z) - 1)).toBeLessThan(
          rate < 60 ? 0.04 : 0.02,
        );
      }
      tick(rate);
      expect(player.stats().core).toBe(0);
    },
  );
  it("packs a direction into one float and back", () => {
    // The same steps as `direction` in the shader.
    const open = (v: number) => {
      const high = Math.floor(v / 4096);
      const e = [high, v - high * 4096].map((c) => c / 2047.5 - 1);
      const n = new Vector3(e[0], e[1], 1 - Math.abs(e[0]) - Math.abs(e[1]));
      if (n.z < 0)
        n.set(
          (1 - Math.abs(e[1])) * (e[0] < 0 ? -1 : 1),
          (1 - Math.abs(e[0])) * (e[1] < 0 ? -1 : 1),
          n.z,
        );
      return n.normalize();
    };
    for (let i = 0; i < 400; i++) {
      const z = 1 - (2 * (i + 0.5)) / 400,
        r = Math.sqrt(1 - z * z),
        a = i * 2.39996;
      const way = new Vector3(r * Math.cos(a), r * Math.sin(a), z);
      const packed = packDirection(way);
      expect(Math.fround(packed)).toBe(packed);
      expect(Vector3.Dot(open(packed), way)).toBeGreaterThan(0.99999);
    }
  });
  it("cases and broken parts stay on their side of a wall", () => {
    const furthest = (wall?: number) => {
      let far = 0;
      const spy = vi
        .spyOn(Buffer.prototype, "updateDirectly")
        .mockImplementation((data, _offset, count = 0) => {
          const d = data as Float32Array;
          // Solid pieces: 12 numbers each, place first.
          if (d.length !== FEEL_CAPS.solids * 12) return;
          for (let i = 0; i < count; i++) far = Math.max(far, d[i * 12]);
        });
      const player = createFeelPlayer(scene, ship, {
        wall: ([x], [ux], max) =>
          wall !== undefined && ux > 0 ? Math.max(0, (wall - x) / ux) : max,
      });
      for (let i = 0; i < 6; i++)
        player.droneLoss({
          loss: "plates",
          at: () => new Vector3(0, 1.2, 0),
          away: new Vector3(1, 0, 0),
          radiusM: 0.45,
          color: "#99dd22",
          deck: 0,
        });
      tick(240);
      player.dispose();
      spy.mockRestore();
      return far;
    };
    expect(furthest()).toBeGreaterThan(1.5);
    expect(furthest(0.9)).toBeLessThan(0.9 + 1e-3);
    expect(furthest(0.9)).toBeGreaterThan(0.7);
  });
  it("a swing at nothing strikes nothing", () => {
    const { player, kinds } = listen();
    player.swing({
      ...close,
      rays: [{ end: new Vector3(0, 1, -1.8), struck: false }],
    });
    tick(30);
    expect(kinds()).toEqual(["swing"]);
  });
  it("many charges at once stay inside the caps", () => {
    const { player } = listen();
    for (let i = 0; i < 12; i++) {
      player.blast("a", new Vector3(i, 0, 0), 0, 3.5);
      player.fuse("a", () => new Vector3(i, 0, 0), 0);
      tick();
      const s = player.stats();
      expect(s.core).toBeLessThanOrEqual(FEEL_CAPS.core);
      expect(s.ambient).toBeLessThanOrEqual(FEEL_CAPS.ambient);
      expect(s.solids).toBeLessThanOrEqual(FEEL_CAPS.solids);
    }
    player.dispose();
    expect(() => tick(5)).not.toThrow();
  });
});

it("handling a gun is told but never looks like a shot", () => {
  const player = createFeelPlayer(scene, ship);
  const heard: WeaponEvent[] = [];
  player.onEvent((e) => heard.push(e));
  const pose = { position: new Vector3(1, 1, -2), direction: Vector3.Down() };
  for (const kind of ["dry", "equip", "holster"] as const)
    player.handle(kind, weaponFeel("plasma.pistol"), "a", pose);
  expect(heard.map((e) => [e.kind, e.x, e.y])).toEqual([
    ["dry", 1, 2],
    ["equip", 1, 2],
    ["holster", 1, 2],
  ]);
  tick();
  expect(player.stats()).toMatchObject({ rounds: 0, solids: 0 });
  expect(player.stats().core).toBeLessThanOrEqual(1);
});

describe("arena drones", () => {
  const drone: SeenDrone = {
    id: "d1",
    type: "shield",
    x: 2,
    y: 3,
    z: 1.2,
    yaw: 0,
    guarded: true,
    open: 0,
    hurt: false,
    wreck: false,
  };
  const build = { radiusM: 0.5, guardHalfAngle: 1.05, color: "#9ad53a" };
  it("lose plates, shell and life once each, and nothing on first sight", () => {
    const lost: string[] = [];
    const hits = createDroneHits(
      (e) => lost.push(`${e.loss} ${e.at()?.asArray()}`),
      () => build,
    );
    const see = (over: Partial<SeenDrone>) =>
      hits.step([{ ...drone, ...over }], 1);
    see({ hurt: true });
    hits.step([], 1);
    expect(lost).toEqual([]);
    see({});
    see({ guarded: false });
    see({ guarded: false });
    see({ guarded: false, hurt: true });
    see({ guarded: false, hurt: true, wreck: true, x: 4 });
    see({ guarded: false, hurt: true, wreck: true });
    expect(lost).toEqual([
      "plates 2,2.2,-3",
      "shell 2,2.2,-3",
      "down 4,2.2,-3",
    ]);
  });
  it("stop a round with their plates only from the front and while shut", () => {
    const hits = createDroneHits(vi.fn(), (type) => ({
      ...build,
      guardHalfAngle: type === "shield" ? 1.05 : undefined,
    }));
    const at = (over: Partial<SeenDrone>, x: number, y: number) => {
      hits.step([{ ...drone, ...over }], 0);
      return hits.material(x, y);
    };
    expect(at({}, 2, 3.5)).toBe("armor");
    expect(at({}, 2, 2.5)).toBe("drone");
    expect(at({ yaw: Math.PI }, 2, 2.5)).toBe("armor");
    expect(at({ yaw: 6.2 }, 2, 3.5)).toBe("armor");
    expect(at({ open: 1 }, 2, 3.5)).toBe("drone");
    expect(at({ guarded: false }, 2, 3.5)).toBe("drone");
    expect(at({ type: "scout" }, 2, 3.5)).toBe("drone");
    expect(at({}, 2, 5)).toBeUndefined();
  });
  it("fall apart inside the caps and leave nothing behind", () => {
    const player = createFeelPlayer(scene, ship);
    const lose = (loss: DroneLoss) =>
      player.droneLoss({
        loss,
        at: () => new Vector3(0, 1.2, 0),
        away: new Vector3(0, 0, -1),
        radiusM: 0.5,
        color: "#9ad53a",
        deck: 0,
      });
    lose("plates");
    const meshes = scene.meshes.length;
    const { solids } = player.stats();
    expect(solids).toBeGreaterThan(5);
    for (let i = 0; i < 40; i++) lose("down");
    tick(4);
    const now = player.stats();
    expect(now.core).toBeLessThanOrEqual(FEEL_CAPS.core);
    expect(now.ambient).toBeLessThanOrEqual(FEEL_CAPS.ambient);
    expect(now.solids).toBeLessThanOrEqual(FEEL_CAPS.solids);
    expect(scene.meshes.length).toBe(meshes);
    tick(400);
    expect(player.stats()).toMatchObject({ core: 0, ambient: 0, solids: 0 });
    player.dispose();
  });
});

describe("a maker's own colour and heat vent", () => {
  /** Every soft shape drawn over a second of fire, sixteen numbers each. */
  const film = (feel: WeaponFeel, over: Partial<FeelShot> = {}) => {
    const drawn: number[][] = [];
    const spy = vi
      .spyOn(Buffer.prototype, "updateDirectly")
      .mockImplementation((data, _offset, count = 0) => {
        const d = data as Float32Array;
        if (d.length >= FEEL_CAPS.core * 16)
          drawn.push(Array.from(d.subarray(0, count * 16)));
      });
    const player = createFeelPlayer(scene, ship);
    for (let i = 0; i < 6; i++) {
      player.shot({ ...shot(feel.id), feel, ...over });
      tick(5);
    }
    tick(60);
    player.dispose();
    spy.mockRestore();
    return drawn;
  };
  const part = (shape: number) =>
    shape < 15.5 ? Math.floor((Math.floor(shape) + 0.5) / 5) : 0;
  const parts = (frames: number[][]) =>
    new Set(
      frames.flatMap((d) =>
        Array.from({ length: d.length / 16 }, (_, i) => part(d[i * 16 + 3]!)),
      ),
    );
  /** Light in one frame: power by brightness of its colour by size of what faces the camera. */
  const lightOf = (d: number[]) => {
    let sum = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3]! > 15.5 || part(d[i + 3]!) === 1) continue;
      const [r, g, b, power] = d.slice(i + 8, i + 12) as [
        number,
        number,
        number,
        number,
      ];
      sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) * power * d[i + 12]! ** 2;
    }
    return sum;
  };
  const vent = () => ({
    position: new Vector3(0, 1.4, -0.3),
    direction: new Vector3(1, 0, 0),
  });

  it("changes nothing for a gun without the fields", () => {
    for (const id of WEAPON_FEEL_IDS) {
      const feel = weaponFeel(id);
      if (feel.flash.accent || feel.heat.vent) continue;
      const plain = film(feel);
      expect(parts(plain), id).toEqual(new Set([0]));
      // Offering a vent does nothing to a gun that has no use for one.
      expect(film(feel, { vent }), id).toEqual(plain);
    }
  });

  it("puts the second colour outside, never brighter than the first alone", () => {
    for (const id of ["ballistic.pistol", "laser.pistol", "plasma.smg"]) {
      const base = weaponFeel(id);
      const quiet = { sizeM: 0.04, sparks: 0, plumeM: 0.05 };
      for (const flash of [{}, quiet]) {
        const make = (accent?: string) =>
          film(
            defineLegend("legend.x", {
              base: id,
              over: { flash: { ...flash, accent } },
            }),
          )[0]!;
        const plain = make();
        expect(lightOf(plain)).toBeGreaterThan(0);
        for (const accent of ["#2a78ff", "#f4fff0", "#5dff8f"]) {
          const two = make(accent);
          expect(parts([two])).toEqual(new Set([0, 1, 2]));
          expect(lightOf(two), id + accent).toBeLessThanOrEqual(
            lightOf(plain) * 1.001,
          );
        }
      }
      expect(base.flash.accent).toBeUndefined();
    }
  });

  it("draws a silenced shot without flame, sparks or light on the deck", () => {
    const id = "unique.covert-palisade";
    const loud = weaponFeel("ballistic.sniper-rifle");
    const quiet = weaponFeel(id);
    // The first frame, before anything has landed: only the flash counts.
    const [a, b] = [loud, quiet].map((feel) =>
      lightOf(film({ ...feel, smoke: { ...feel.smoke, wisps: 0 } })[0]!),
    );
    expect(b).toBeGreaterThan(0);
    expect(b! / a!).toBeLessThan(0.1);
  });

  it("vents once after the last shot, and again only when it has cooled", () => {
    const feel = defineLegend("legend.x", {
      base: "ballistic.smg",
      over: { heat: { perShot: 0.3, vent: { puffs: 3 } } },
    });
    const player = createFeelPlayer(scene, ship);
    const exit = vi.fn(vent);
    const burst = (shots: number) => {
      for (let i = 0; i < shots; i++) {
        player.shot({ ...shot("ballistic.smg"), feel, vent: exit });
        tick(6);
      }
    };
    burst(1);
    tick(60);
    expect(exit, "one shot leaves it cold").not.toHaveBeenCalled();
    burst(8);
    expect(exit, "not while firing").not.toHaveBeenCalled();
    tick(25);
    expect(exit).toHaveBeenCalledTimes(1);
    burst(4);
    tick(40);
    expect(exit, "still hot from before").toHaveBeenCalledTimes(1);
    tick(200);
    burst(8);
    tick(40);
    expect(exit).toHaveBeenCalledTimes(2);
  });
});
