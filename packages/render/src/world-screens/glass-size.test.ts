import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { fixtureSize } from "@sidereal/content/ship-prefab";
import {
  DEVICE_GLASS,
  deviceGlasses,
  SCREEN_GLASS,
} from "@sidereal/content/station-screen-glass";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipScreens } from "@sidereal/sim/ship-cameras";
import { expect, test } from "vitest";
import cabin from "../prefab-ship/cabin-kit.json";
import { fleetUrl } from "../prefab-ship/fleet-components";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";
import { loadVerifiedGlbGeometry } from "../prefab-ship/glb-library";
import { stationFurnishTestKit } from "../station-furnish/furnish-test-kit";
import { glassPart } from "./glass";

test("a page covers the whole visible glass of a wall screen, not only its shape", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    kit = stationFurnishTestKit(),
    wall = Object.entries(SCREEN_GLASS).filter(([id]) =>
      kit.has(`picture.${id}`),
    );
  expect(wall.map(([id]) => id)).toEqual(
    expect.arrayContaining(["chart.orbit", "screen.wall.1", "screen.wall.4"]),
  );
  for (const [id, glass] of wall) {
    // Each of these has a page, so none stays dark without its painted picture.
    expect(id).toMatch(/^(chart|screen)\./);
    // What is painted on the glass while no page is on it lies from edge to edge.
    const [painted] = kit.piece(`picture.${id}`)!.lods,
      points = Object.values(painted!)
        .flat()
        .flatMap(({ positions }) => positions),
      edges = (axis: number) => {
        const all = points.filter((_, i) => i % 3 === axis);
        return [Math.min(...all), Math.max(...all)] as const;
      },
      page = glassPart(scene, id, { ...glass, shape: "flat" }),
      { minimum, maximum } = page.getBoundingInfo().boundingBox,
      [x, y, z] = glass.at;
    for (const [drawn, covered] of [
      [edges(0), [x + minimum.x, x + maximum.x]],
      [edges(2), [z + minimum.y, z + maximum.y]],
    ] as const)
      drawn.forEach((edge, i) =>
        expect(Math.abs(edge - covered[i]!), id).toBeLessThan(0.002),
      );
    // Before the paint, seen from the room.
    expect(y, id).toBeLessThan(edges(1)[0]);
  }
  engine.dispose();
});

test("the pictures on a ship's desks stand before what is painted there", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = prefabById("fed.m.heron-plan")!,
    screens = shipScreens(ship);
  expect(screens.map(({ id }) => id).sort()).toEqual(
    ["front/main", "front/port", "front/starboard", "s/side", "s/watch"].map(
      (id) => `post-${id}`,
    ),
  );
  for (const screen of screens) {
    const desk = ship.fixtures!.find(
        ({ id }) => id === screen.id.split("/")[0],
      )!,
      { sha256 } = cabin.pieces.find(({ id }) => id === `prop.${desk.design}`)!,
      file = await fleetAsset(fleetUrl(sha256)).arrayBuffer(),
      { primitives } = await loadVerifiedGlbGeometry(
        scene,
        desk.design,
        new Uint8Array(file),
        sha256,
      ),
      points = primitives
        .filter(({ material }) => material.startsWith("emit"))
        .flatMap(({ positions }) =>
          Array.from({ length: positions.length / 3 }, (_, i) =>
            positions.slice(i * 3, i * 3 + 3),
          ),
        ),
      [w, d] = fixtureSize(desk),
      [x, y] = prefabToShipMetres(ship)([
        desk.at[0] + w / 2,
        desk.at[1] + d / 2,
      ]),
      // The front desk looks to the stern, the other one to port.
      look = desk.facing === "aft" ? 0 : Math.PI / 2,
      [turn, lean] = [screen.facingDeg, screen.leanDeg].map(
        (deg) => (deg * Math.PI) / 180,
      ) as [number, number],
      out = [
        Math.sin(turn) * Math.cos(lean),
        Math.cos(turn) * Math.cos(lean),
        Math.sin(lean),
      ] as const,
      before = points.flatMap(([right, up, away]) => {
        const dx =
            x + Math.cos(look) * right! + Math.sin(look) * away! - screen.at[0],
          dy =
            y - Math.sin(look) * right! + Math.cos(look) * away! - screen.at[1],
          dz = up! - screen.at[2],
          side = dx * Math.cos(turn) - dy * Math.sin(turn);
        return Math.abs(side) < screen.widthM / 2 &&
          Math.abs(dz) < screen.heightM / 2
          ? [dx * out[0] + dy * out[1] + dz * out[2]]
          : [];
      });
    expect(before.length, screen.id).toBeGreaterThan(3);
    expect(Math.max(...before), screen.id).toBeLessThan(-0.003);
    expect(Math.max(...before), screen.id).toBeGreaterThan(-0.015);
  }
  engine.dispose();
});

test("furniture panes match the shipped glass, including each half of the console", () => {
  const kit = stationFurnishTestKit();
  for (const piece of Object.keys(DEVICE_GLASS)) {
    const points = Object.values(kit.piece(piece)!.lods[0]!)
      .flat()
      .flatMap(({ positions }) => positions);
    for (const pane of deviceGlasses(piece, [0, 0, 0], 0)) {
      const [x, y, z] = pane.at,
        turn = ((180 - pane.facingDeg) * Math.PI) / 180,
        tilt = (pane.leanDeg * Math.PI) / 180;
      const near: number[][] = [];
      for (let i = 0; i < points.length; i += 3) {
        const dx = points[i]! - x,
          dy = points[i + 1]! - y,
          dz = points[i + 2]! - z,
          along = dx * Math.cos(turn) + dy * Math.sin(turn),
          out = dx * Math.sin(turn) - dy * Math.cos(turn),
          depth = out * Math.cos(tilt) + dz * Math.sin(tilt),
          up = dz * Math.cos(tilt) - out * Math.sin(tilt);
        if (
          Math.abs(depth) < 0.004 &&
          Math.abs(along) < pane.widthM / 2 + 0.002 &&
          Math.abs(up) < pane.heightM / 2 + 0.002
        )
          near.push([along, up]);
      }
      for (const [i, span] of [pane.widthM, pane.heightM].entries()) {
        const coords = near.map((v) => v[i]!);
        expect(Math.min(...coords), piece).toBeCloseTo(-span / 2, 2);
        expect(Math.max(...coords), piece).toBeCloseTo(span / 2, 2);
      }
    }
  }
});
