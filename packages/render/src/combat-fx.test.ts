import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi, onTestFinished } from "vitest";
import { createCombatFx, type CombatActionState } from "./combat-fx";
import type { VoxelFxPlayer } from "./equipment/voxel-item-fx";

const mate = { id: "mate", connected: true, deckId: "A", shotSequence: 0n };
const shot: CombatActionState = {
  characterId: mate.id,
  crewItemId: "pistol",
  definitionId: "compact-pistol",
  mode: "beam",
  shotSequence: 1n,
  shotMicros: 100n,
  points: [[2, 1, 0]],
  originX: 0,
  originY: 0,
  landX: 0,
  landY: 0,
  detonated: false,
  blastRadiusM: 0,
  reloadSequence: 0n,
  stunSequence: 0n,
};
const other = {
  ...shot,
  crewItemId: "compact-carbine",
  definitionId: "carbine",
  shotMicros: 200n,
};
const cleared = { ...shot, shotMicros: 0n, shotSequence: 0n, points: [] };
function setup() {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("deck", scene);
  const held = {
    itemId: "pistol",
    muzzle: () => undefined,
    playItem: vi.fn(),
    reload: vi.fn(),
  };
  const body = { root, held, shoot: vi.fn(), play: vi.fn() };
  const fx = {
    shot: vi.fn(),
    feel: { emit: vi.fn(), reload: vi.fn(), stunned: vi.fn() },
  };
  const combat = createCombatFx(
    scene,
    root,
    fx as unknown as VoxelFxPlayer,
    () => body,
  );
  onTestFinished(() => {
    combat.dispose();
    scene.dispose();
    engine.dispose();
  });
  return { combat, body, fx };
}

it("fires and recoils once on each gun's first round for both shooter and existing observer", () => {
  for (const viewer of ["mate", "viewer"]) {
    const { combat, body, fx } = setup();
    const sync = (rows: CombatActionState[]) =>
      combat.sync(rows, viewer, viewer === "mate" ? [] : [mate], "A");
    sync([]);
    sync([shot]);
    expect(fx.shot).toHaveBeenCalledTimes(1);
    expect(body.shoot).toHaveBeenCalledTimes(1);
    body.held.itemId = "compact-carbine";
    sync([shot]);
    expect(body.shoot).toHaveBeenCalledTimes(1);
    sync([other]);
    sync([other]);
    sync([shot]);
    sync([other]);
    expect(fx.shot).toHaveBeenCalledTimes(2);
    expect(body.shoot).toHaveBeenCalledTimes(2);
    expect(body.held.playItem).toHaveBeenCalledTimes(2);
  }
});
it("never plays history on arrival, late actions, loss of sight, deck changes or reconnect", () => {
  const { combat, body, fx } = setup();
  combat.sync([], "viewer", [{ ...mate, shotSequence: 1n }]);
  combat.sync([shot], "viewer", [mate]);
  combat.sync([cleared], "viewer", [mate]);
  combat.sync([shot], "viewer", [mate]);
  combat.sync([], "viewer", []);
  combat.sync([other], "viewer", []);
  combat.sync([other], "viewer", [mate]);
  combat.sync([{ ...other, shotMicros: 300n }], "viewer", [
    { ...mate, deckId: "B" },
  ]);
  combat.sync([], "viewer", [{ ...mate, connected: false }]);
  combat.sync([{ ...other, shotMicros: 400n }], "viewer", [mate]);
  combat.sync([], undefined, []);
  combat.sync([{ ...other, shotMicros: 500n }], "viewer", [mate]);
  expect(fx.shot).not.toHaveBeenCalled();
  expect(body.shoot).not.toHaveBeenCalled();
  combat.sync([{ ...other, shotMicros: 600n }], "viewer", [mate]);
  expect(body.shoot).toHaveBeenCalledTimes(1);
});
it("uses the first reload, stun or spin-up of a visible character once", () => {
  for (const first of [
    { reloadSequence: 1n },
    { stunSequence: 1n },
    { spinStart: 1n, spinUpMs: 100 },
  ]) {
    const { combat, body, fx } = setup();
    combat.sync([], "viewer", [mate]);
    const action = { ...cleared, ...first };
    combat.sync([action], "viewer", [mate]);
    combat.sync([action], "viewer", [mate]);
    combat.sync([], "viewer", []);
    combat.sync([action], "viewer", [mate]);
    expect(body.held.reload).toHaveBeenCalledTimes(
      first.reloadSequence ? 1 : 0,
    );
    expect(body.play).toHaveBeenCalledTimes(first.stunSequence ? 1 : 0);
    expect(fx.feel.emit).toHaveBeenCalledTimes(first.spinStart ? 1 : 0);
    expect(body.shoot).not.toHaveBeenCalled();
  }
});

it("re-baselines a missing action stream even if the body stays loaded", () => {
  const { combat, body, fx } = setup();
  combat.sync([shot], "viewer", [mate]);
  combat.sync([], "viewer", [mate]);
  combat.sync([], "viewer", [mate]);
  combat.sync([other], "viewer", [mate]);
  expect(fx.shot).not.toHaveBeenCalled();
  combat.sync([{ ...other, shotMicros: 300n }], "viewer", [mate]);
  expect(body.shoot).toHaveBeenCalledTimes(1);
});

it("admits drones from their own list without admitting a crew row outside sight", () => {
  const { combat, fx } = setup();
  const drone = { ...shot, characterId: "drone", shotMicros: undefined };
  combat.sync([shot], "viewer", [], "A", [drone]);
  combat.sync([other], "viewer", [], "A", [{ ...drone, shotSequence: 2n }]);
  expect(fx.shot).toHaveBeenCalledTimes(1);
  expect(fx.shot.mock.calls[0]?.[3]).toMatchObject({ shooterId: "drone" });
});
