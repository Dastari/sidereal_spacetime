import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { hostedStation } from "@sidereal/sim/station-structure";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { stationFronts } from "../station/facades";
import { BOW_DOOR_AT, createBowDoor } from "./bow-door";

it("is there only inside, while the landing pad stands, and opens for who walks up", () => {
  const scene = new Scene(new NullEngine()),
    door = createBowDoor(scene, new TransformNode("ship", scene), "industrial"),
    seen = () => door.meshes().filter((mesh) => mesh.isEnabled()).length,
    /** Width of everything that is drawn, at each place. */
    drawn = () =>
      door
        .meshes()
        .flatMap((mesh) =>
          mesh
            .thinInstanceGetWorldMatrices()
            .map(({ m }) => [m[0]!, m[12]!] as const),
        );
  expect(seen()).toBe(0);
  door.setInside(true);
  expect(seen()).toBe(0);
  door.setStands(true);
  expect(seen()).toBe(door.meshes().length);
  const shut = drawn();
  door.update([{ x: 2, y: 0 }], 5);
  expect(drawn()).toEqual(shut);
  door.update([{ x: BOW_DOOR_AT[0], y: BOW_DOOR_AT[1] - 0.8 }], 5);
  const open = drawn();
  // The leaves are gone into the jambs, the frame stays.
  expect(open.filter(([wide]) => !wide).length).toBe(14);
  expect(open.filter(([wide]) => wide)).toEqual(
    shut.filter((_, i) => open[i]![0]),
  );
  door.update([], 5);
  expect(drawn()).toEqual(shut);
  door.setInside(false);
  expect(seen()).toBe(0);
  door.dispose();
  scene.getEngine().dispose();
});

it("has plates and air intakes on the walls of a home, and no front inside its core", () => {
  const station = hostedStation({
      stationId: "pad-test",
      planId: HOME_PAD_PLAN.id,
      planRevision: HOME_PAD_PLAN.revision,
    })!,
    fronts = stationFronts(station, new Map(), new Set());
  expect(fronts.length).toBeGreaterThan(4);
  for (const { walls, facade } of fronts) {
    for (const { rooms } of walls) expect(rooms).not.toContain("core-door");
    expect(
      facade.parts.filter(({ id }) => /\.(tanks|fans|pipes|crane)\./.test(id)),
    ).toEqual([]);
  }
});
