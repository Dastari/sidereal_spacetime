import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { createShipWoundLayer } from "./prefab-ship/ship-wounds";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import { shipFx } from "./ship-breaks";

const doc = prefabById("fed.s.wren")!,
  catalog = prefabComponentCatalogFor("ship-components-v1@4");

function stage(exteriorOnly = true) {
  const scene = new Scene(new NullEngine()),
    ship = new TransformNode("ship", scene),
    // As the own ship: its view is inside the node that moves and is fired at.
    root = new TransformNode("view", scene),
    hull = MeshBuilder.CreateBox("hull", { size: 7, height: 5 }, scene);
  hull.parent = root;
  root.parent = ship;
  ship.position.x = 30;
  ship.rotation.y = Math.PI;
  const layer = createShipWoundLayer(scene, root, doc, catalog, {
      exteriorOnly,
    }),
    fx = shipFx(scene);
  let drawn: Shape[] = [],
    leak = 0;
  const batch = {
    strip: (s: Shape, x: number) => {
      drawn.push(s);
      if (s === Shape.Gas) leak = x;
    },
    piece: (s: Shape) => void drawn.push(s),
    flash: () => void drawn.push(Shape.Flash),
  } as unknown as CombatBatch;
  /** How many of each shape stand in the picture at this moment. */
  const look = (now: number) => {
    drawn = [];
    fx.draw(batch, { x: 0, y: 0 }, now, 1, () => 1, false);
    return (shape: Shape) => drawn.filter((s) => s === shape).length;
  };
  return { scene, ship, layer, fx, look, leak: () => leak };
}

it("opens the hull when the shot is there, and a repair ends the fire", () => {
  const { scene, ship, layer, fx, look, leak } = stage();
  fx.fighting = true;
  layer.set("", 0);
  // The row is there at once, the shell in half a second.
  fx.landing.set(ship, 500);
  for (const t of [10, 20, 480]) layer.set("55,31|turret", t);
  expect(look(490)(Shape.Gas)).toBe(0);
  for (const t of [510, 520]) layer.set("55,31|turret", t);
  const then = look(1500);
  expect(then(Shape.Gas)).toBeGreaterThan(0);
  expect(then(Shape.Billow)).toBeGreaterThan(0);
  // The hole is at x = 3.4 of a ship at 30 that has turned round.
  expect(leak()).toBeLessThan(28);
  // The turret is mended, the hole is not.
  layer.set("55,31|", 1600);
  layer.set("55,31|", 1610);
  const after = look(6000);
  expect(after(Shape.Billow)).toBe(0);
  scene.dispose();
});

it("closes only confirmed local repairs in the first frame, even during fire", () => {
  for (const remote of [false, true]) {
    const { scene, ship, layer, fx } = stage(remote);
    fx.fighting = true;
    layer.set("55,31 -56,-1|", 0);
    fx.landing.set(ship, 500);
    // A shorter row containing a fresh hit must still wait for its shot.
    layer.set("12,34|", 10);
    layer.set("12,34|", 20);
    expect(layer.shown().holes).toHaveLength(2);
    layer.set("55,31|", 30);
    expect(layer.shown().holes).toHaveLength(remote ? 2 : 1);
    layer.set("", 40);
    expect(layer.shown().holes).toHaveLength(remote ? 2 : 0);
    layer.set("55,31|", 50);
    expect(layer.shown().holes).toHaveLength(remote ? 2 : 0);
    layer.set("55,31|", 510);
    expect(layer.shown().holes).toHaveLength(1);
    scene.dispose();
  }
});

it("does not blow up what was already broken when it came into view", () => {
  const { scene, layer, fx, look } = stage();
  layer.set("55,31|turret|x", 0);
  layer.set("55,31|turret|x", 10);
  const seen = look(1000);
  expect(seen(Shape.Burn)).toBeGreaterThan(5);
  expect(seen(Shape.Gas) + seen(Shape.Fire) + seen(Shape.Billow)).toBe(0);
  // It still sparks now and then, and stops with the ship.
  expect(fx.busy).toBe(true);
  layer.dispose();
  expect(fx.busy).toBe(false);
  scene.dispose();
});

it("takes a lost ship apart in a row of blasts and lets the wreck burn out", () => {
  const { scene, layer, fx, look } = stage();
  layer.set("", 0);
  layer.set("55,31||x", 10);
  layer.set("55,31||x", 20);
  let most = 0;
  for (let t = 30; t < 4000; t += 50)
    most = Math.max(most, look(t)(Shape.Fire));
  expect(most).toBeGreaterThan(8);
  // Told again with one hole more: it does not end twice.
  layer.set("55,31 -56,-1||x", 4100);
  look(120_000);
  layer.set("55,31 -56,-1||x", 120_100);
  const wreck = look(121_000);
  expect(wreck(Shape.Fire)).toBe(0);
  // It stays burnt until somebody saves it.
  expect(wreck(Shape.Burn)).toBeGreaterThan(5);
  layer.set("", 121_100);
  expect(fx.busy).toBe(false);
  scene.dispose();
});
