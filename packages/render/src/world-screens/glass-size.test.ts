import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { COMMAND_POST } from "@sidereal/content/ship-prefab";
import { SCREEN_GLASS } from "@sidereal/content/station-screen-glass";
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

test("the pictures on a ship's desk stand before what is painted there", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    { sha256 } = cabin.pieces.find(({ id }) => id === `prop.${COMMAND_POST}`)!,
    file = await fleetAsset(fleetUrl(sha256)).arrayBuffer(),
    desk = await loadVerifiedGlbGeometry(
      scene,
      "desk",
      new Uint8Array(file),
      sha256,
    ),
    points = desk.primitives
      .filter(({ material }) => material.startsWith("emit"))
      .flatMap(({ positions }) =>
        Array.from({ length: positions.length / 3 }, (_, i) =>
          positions.slice(i * 3, i * 3 + 3),
        ),
      ),
    ship = prefabById("fed.m.heron-plan")!,
    post = ship.fixtures!.find(({ design }) => design === COMMAND_POST)!,
    // The desk is three metres wide and one deep.
    [x, y] = prefabToShipMetres(ship)([post.at[0] + 0.5, post.at[1] + 1.5]);
  for (const screen of shipScreens(ship)) {
    const [turn, lean] = [screen.facingDeg, screen.leanDeg].map(
        (deg) => (deg * Math.PI) / 180,
      ) as [number, number],
      out = [
        Math.sin(turn) * Math.cos(lean),
        Math.cos(turn) * Math.cos(lean),
        Math.sin(lean),
      ] as const,
      before = points.flatMap(([right, up, away]) => {
        const [dx, dy, dz] = [
            x + right! - screen.at[0],
            y + away! - screen.at[1],
            up! - screen.at[2],
          ],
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
