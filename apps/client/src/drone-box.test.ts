import { test, expect } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { droneSelection } from "./drone-box";

test("box uses only drawn contacts, exposed damaged fittings and selected hull cells of the current ship", () => {
  const ship = {
    doc: prefabById("ind.m.mule-plan")!,
    catalog: defaultPrefabComponentCatalog(),
  };
  const parts = prefabShipObjects(ship.doc, ship.catalog);
  const part = parts.find(
    (p) => p.id.startsWith("mount:") && p.attach !== "interior",
  )!;
  const mount = {
    id: "exterior",
    shipId: "mine",
    objectId: part.id,
    componentId: part.componentId,
    hp: 1,
    maxHp: 10,
  };
  const voxel = {
    id: "cell",
    vx: 0,
    vy: 0,
    vz: 0,
    integrity: 0.5,
    shipId: "mine",
  };
  const db = {
    ownShipComponentDamage: {
      iter: () => [
        mount,
        { ...mount, id: "healthy", hp: 10 },
        { ...mount, id: "stale", componentId: "gone" },
        { ...mount, id: "other", shipId: "other" },
      ],
    },
    ownShipVoxelDamage: {
      iter: () => [
        voxel,
        voxel,
        { ...voxel, id: "behind", vx: 16000 },
        { ...voxel, id: "other", shipId: "other" },
      ],
    },
    visibleShipMotion: {
      iter: () =>
        ["mine", "wreck", "stale", "hidden", "outside"].map((shipId) => ({
          shipId,
        })),
    },
  } as unknown as Parameters<typeof droneSelection>[3];
  const result = droneSelection(
    { x: 100, y: 120, w: 40, h: 40 },
    { clientWidth: 600, clientHeight: 400 },
    {
      dronePoint: ([x]) => (x > 500 ? undefined : { x: 120, y: 140 }),
      targetFrames: (tracks) => {
        expect(tracks).toEqual(
          ["wreck", "stale", "hidden", "outside"].map((id) => ({
            key: "space:ship:" + id,
          })),
        );
        return [
          { x: 0.2, y: 0.35, size: 0.1 },
          "gone",
          undefined,
          { x: 0.9, y: 0.35, size: 0.1 },
        ];
      },
    },
    db,
    "mine",
    ship,
  );
  expect(result).toEqual({
    damageIds: ["exterior", "cell"],
    targets: ["wreck"],
  });
});
