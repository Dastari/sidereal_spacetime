import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { crewItem } from "@sidereal/content/crew-items";
import { GRENADE } from "@sidereal/content/weapon-feel";
import { createCombatFx, type CombatActionState } from "./combat-fx";
import { createVoxelFxPlayer, crewItemFxTint } from "./equipment/voxel-item-fx";

const action = (over: Partial<CombatActionState> = {}): CombatActionState => ({
  characterId: "mate",
  crewItemId: "shotgun",
  mode: "pellets",
  shotSequence: 0n,
  points: [],
  originX: 0,
  originY: 0,
  landX: 0,
  landY: 0,
  detonated: false,
  blastRadiusM: 0,
  reloadSequence: 0n,
  stunSequence: 0n,
  ...over,
});

function fakeFx() {
  return {
    shot: vi.fn(),
    melee: vi.fn(),
    feel: {
      reload: vi.fn(),
      stunned: vi.fn(),
      burning: vi.fn(),
      shielded: vi.fn(),
      knocked: vi.fn(),
      groundFault: vi.fn(),
      fuse: vi.fn(),
      blast: vi.fn(),
      handle: vi.fn(),
      later: vi.fn((_s: number, run: () => void) => run()),
    },
  };
}

describe("combat FX from accepted combat actions", () => {
  it("plays a shot once per new sequence with every server ray, reloads and stuns", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const ship = new TransformNode("ship", scene);
    const fx = fakeFx();
    const body = {
      root: new TransformNode("body", scene),
      held: {
        muzzle: () => undefined,
        playItem: vi.fn(),
        reload: vi.fn(),
      },
    };
    const combat = createCombatFx(scene, ship, fx as never, (id) =>
      id === "mate" ? (body as never) : undefined,
    );
    // The first row is a baseline: nothing replays on arrival.
    combat.sync([action({ shotSequence: 4n, reloadSequence: 2n })]);
    expect(fx.shot).not.toHaveBeenCalled();
    const points: [number, number, number][] = [
      [1, 5, 1],
      [2, 5, 0],
    ];
    combat.sync([action({ shotSequence: 5n, reloadSequence: 2n, points })]);
    expect(fx.shot).toHaveBeenCalledTimes(1);
    const [item, muzzle, rays] = fx.shot.mock.calls[0];
    expect(item.id).toBe("shotgun");
    expect(body.held.playItem).toHaveBeenCalledWith("fire");
    // Ship-local (x, y) -> render (x, height, -y), at the muzzle height (the server shot is planar).
    expect(rays).toHaveLength(2);
    expect(rays[0].end.x).toBe(1);
    expect(rays[0].end.z).toBe(-5);
    expect(rays[0].end.y).toBeCloseTo(muzzle.position.y);
    expect(rays.map((r: { struck: boolean }) => r.struck)).toEqual([
      true,
      false,
    ]);
    // same sequence again: nothing
    combat.sync([action({ shotSequence: 5n, reloadSequence: 2n, points })]);
    expect(fx.shot).toHaveBeenCalledTimes(1);
    combat.sync([
      action({ shotSequence: 5n, reloadSequence: 3n, stunSequence: 1n }),
    ]);
    expect(body.held.reload).toHaveBeenCalledTimes(1);
    expect(fx.feel.reload).toHaveBeenCalledTimes(1);
    expect(fx.feel.reload.mock.calls[0][0].id).toBe("ballistic.shotgun");
    expect(fx.feel.stunned).toHaveBeenCalledTimes(1);
    // Listeners are told which weapon it was, not only how it looks.
    expect(fx.shot.mock.calls[0][3].definitionId).toBe("shotgun");
    expect(fx.feel.reload.mock.calls[0][3]).toBe("shotgun");
    combat.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("draws a fire, a shield and a knock-out for as long as the server says", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const fx = fakeFx();
    const body = { root: new TransformNode("body", scene) };
    let clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const combat = createCombatFx(
      scene,
      new TransformNode("ship", scene),
      fx as never,
      (id) => (id === "drone" ? (body as never) : undefined),
    );
    const row = (effect: string, endsAt: number, targetId = "drone") => ({
      key: `${targetId}|${effect}@1`,
      targetId,
      effect,
      endsAt,
    });
    const fire = row("burning", 4000);
    combat.syncEffects([fire, row("shield", 6000, "out of sight")]);
    combat.syncEffects([fire]);
    expect(fx.feel.burning).toHaveBeenCalledTimes(1);
    expect(fx.feel.shielded).not.toHaveBeenCalled();
    const at = fx.feel.burning.mock.calls[0][1];
    expect(at()).toBe(body.root.position);
    clock = 4000;
    expect(at()).toBeUndefined();
    // A shield that is used up ends with its row.
    combat.syncEffects([
      row("shield", 9000),
      row("knockout", 5000),
      row("groundfault", 4700),
    ]);
    expect(fx.feel.groundFault).toHaveBeenCalledWith(
      "drone",
      body.root.position,
      3.5,
    );
    expect(fx.feel.knocked).toHaveBeenCalledTimes(1);
    expect(fx.feel.stunned).toHaveBeenCalledTimes(1);
    const shield = fx.feel.shielded.mock.calls[0][1];
    expect(shield()).toBeTruthy();
    combat.syncEffects([]);
    expect(shield()).toBeUndefined();
    combat.dispose();
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
  });

  it("a swing says whether it struck; a thrown charge blasts at the server's detonation", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const ship = new TransformNode("ship", scene);
    const fx = fakeFx();
    const body = { root: new TransformNode("body", scene), play: vi.fn() };
    const combat = createCombatFx(
      scene,
      ship,
      fx as never,
      () => body as never,
    );
    combat.sync([action({ crewItemId: "baton", mode: "melee" })]);
    combat.sync([
      action({
        crewItemId: "baton",
        mode: "melee",
        shotSequence: 1n,
        points: [[0, 1.8, 0]],
      }),
    ]);
    expect(fx.melee).toHaveBeenCalledTimes(1);
    expect(fx.melee.mock.calls[0][2][0].struck).toBe(false);
    combat.sync([
      action({
        crewItemId: "baton",
        mode: "melee",
        shotSequence: 2n,
        points: [[0, 1, 1]],
      }),
    ]);
    expect(fx.melee).toHaveBeenCalledTimes(2);
    expect(fx.melee.mock.calls[1][2][0].struck).toBe(true);
    const grenade = (over: Partial<CombatActionState>) =>
      action({
        crewItemId: "grenade",
        mode: "thrown",
        shotSequence: 3n,
        landX: 0,
        landY: 4,
        blastRadiusM: 3.5,
        points: [[0, 4, 0]],
        ...over,
      });
    combat.sync([grenade({})]);
    expect(body.play).toHaveBeenLastCalledWith("throw", GRENADE.throwS);
    expect(fx.feel.fuse).toHaveBeenCalledTimes(1);
    expect(fx.feel.blast).not.toHaveBeenCalled();
    combat.sync([grenade({ detonated: true })]);
    expect(fx.feel.blast).toHaveBeenCalledTimes(1);
    const [, at, , radius] = fx.feel.blast.mock.calls[0];
    expect([at.x, at.z, radius]).toEqual([0, -4, 3.5]);
    combat.sync([grenade({ detonated: true })]);
    expect(fx.feel.blast).toHaveBeenCalledTimes(1);
    combat.dispose();
    scene.dispose();
    engine.dispose();
  });
});

describe("r001 FX player", () => {
  it("asks for the face the shot stopped at, and takes a body over it", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const ship = new TransformNode("ship", scene);
    const fx = fakeFx();
    const body = { root: new TransformNode("body", scene) };
    const normal = new Vector3(1, 0, 0);
    const surface = vi.fn(() => ({ material: "glass" as const, normal }));
    const combat = createCombatFx(
      scene,
      ship,
      fx as never,
      () => body as never,
      {
        onBody: (x, _y, shooter) =>
          x > 5 && shooter === "mate" ? "armor" : undefined,
        surface,
      },
    );
    combat.sync([action()]);
    const points = [
      [1, 5, 1, 0.8],
      [9, 5, 1, 0.8],
      [3, 60, 0, 1.3],
    ] as [number, number, number, number][];
    combat.sync([action({ shotSequence: 1n, originX: 2, originY: 3, points })]);
    expect(surface.mock.calls).toEqual([[[2, 3], [1, 5], 0.8]]);
    const rays = fx.shot.mock.calls[0][2];
    expect(rays[0]).toMatchObject({ surface: "glass", normal });
    expect(rays[1].surface).toBe("armor");
    expect(rays[1].normal).toBeUndefined();
    expect(rays[2].surface).toBeUndefined();
    // The end is the server's, whatever face was found.
    expect([rays[0].end.x, -rays[0].end.z]).toEqual([1, 5]);
    combat.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("shows drawing and putting away once each, never on arrival, and a dry trigger only in hand", () => {
    const engine = new NullEngine();
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(50);
    const scene = new Scene(engine);
    const ship = new TransformNode("ship", scene);
    const fx = fakeFx();
    const held = {
      phase: "held" as string | null,
      itemId: "rifle",
      muzzle: () => undefined,
      playItem: vi.fn(),
      reload: vi.fn(),
    };
    const body = { root: new TransformNode("body", scene), held };
    const combat = createCombatFx(scene, ship, fx as never, (id) =>
      id === "me" ? (body as never) : undefined,
    );
    const frames = (n: number) => {
      for (let i = 0; i < n; i++)
        scene.onBeforeRenderObservable.notifyObservers(scene);
    };
    const kinds = () => fx.feel.handle.mock.calls.map((c) => c[0]);
    combat.sync([], "me");
    frames(2);
    held.phase = "stowed";
    frames(2);
    expect(kinds()).toEqual([]);
    frames(40);
    held.phase = "held";
    frames(5);
    held.phase = null;
    frames(3);
    held.phase = "held";
    frames(3);
    held.phase = "stowed";
    frames(5);
    expect(kinds()).toEqual(["equip", "holster"]);
    combat.dry("me");
    expect(kinds()).toHaveLength(2);
    held.phase = "held";
    frames(1);
    combat.dry("me");
    combat.dry("nobody");
    expect(kinds().slice(2)).toEqual(["equip", "dry"]);
    expect(fx.shot).not.toHaveBeenCalled();
    combat.dispose();
    held.phase = "stowed";
    frames(2);
    expect(kinds()).toHaveLength(4);
    scene.dispose();
    engine.dispose();
  });

  it("instances the authored FX GLBs for a shot and tints emit-slot effects", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const original = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
    const spy = vi
      .spyOn(SceneLoader, "LoadAssetContainerAsync")
      .mockImplementation((_base, file, s) =>
        original(
          "",
          "data:model/gltf-binary;base64," +
            readFileSync(
              new URL(
                "../../../assets/runtime/crew/items/r001/" + String(file),
                import.meta.url,
              ),
            ).toString("base64"),
          s,
          undefined,
          ".glb",
        ),
      );
    const meshes: unknown[] = [];
    const player = createVoxelFxPlayer(
      scene,
      new TransformNode("ship", scene),
      {
        onMesh: (m) => meshes.push(m),
      },
    );
    // Something that shoots but has no firing look of its own.
    const stunner = { ...crewItem("stun-gun"), id: "arc-tool" };
    player.shot(
      stunner,
      { position: new Vector3(0, 1.3, 0), direction: new Vector3(0, 0, -1) },
      [{ end: new Vector3(0, 1.3, -6), struck: true }],
    );
    await vi.waitFor(() => expect(player.count).toBeGreaterThanOrEqual(3));
    // muzzle flash, stun arc (stretched to 6 m) and the impact spark: one GLB parse each
    expect(new Set(spy.mock.calls.map((c) => c[1]))).toEqual(
      new Set([
        "fx/muzzle-flash.glb",
        "fx/stun-arc.glb",
        "fx/impact-spark.glb",
      ]),
    );
    const parsed = spy.mock.calls.length;
    expect(meshes.length).toBeGreaterThan(0);
    // beam-lance is tinted from the item's emit_a slot
    expect(
      crewItemFxTint(crewItem("beam-rifle"), { tint: "emit_a" } as never),
    ).toBeDefined();
    // Guns draw through the pooled weapon-feel batches: no model loads at all.
    player.shot(
      crewItem("rifle"),
      { position: new Vector3(0, 1.3, 0), direction: new Vector3(0, 0, -1) },
      [{ end: new Vector3(0, 1.3, -6), struck: true }],
    );
    expect(player.feel.stats().core).toBeGreaterThan(0);
    expect(spy).toHaveBeenCalledTimes(parsed);
    player.dispose();
    expect(player.count).toBe(0);
    spy.mockRestore();
    scene.dispose();
    engine.dispose();
  });
});

it.each([
  ["beam-rifle", "beam-lance"],
  ["rifle", "tracer"],
])(
  "plays the very first %s discharge from an empty own action baseline",
  (crewItemId, effect) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const fx = fakeFx();
    const combat = createCombatFx(
      scene,
      new TransformNode("ship", scene),
      fx as never,
      () => undefined,
    );
    try {
      combat.sync([], "mate");
      const first = action({
        crewItemId,
        mode: "beam",
        shotSequence: 1n,
        points: [[1, 4, 0]],
      });
      combat.sync([first], "mate");
      combat.sync([first], "mate");
      expect(fx.shot).toHaveBeenCalledTimes(1);
      expect(fx.shot.mock.calls[0][0].fx.projectile).toBe(effect);
    } finally {
      combat.dispose();
      scene.dispose();
      engine.dispose();
    }
  },
);
