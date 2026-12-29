import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { partState, readShip } from "./ship-window";

const doc = prefabById("fed.m.wayfarer-plan")!,
  catalog = defaultPrefabComponentCatalog().revision;
/** Tables of the server as this player is shown them. What is not named is empty. */
const world = (rows: Record<string, object[]>) =>
  new Proxy({} as never, {
    get: (_, name: string) => ({ iter: () => (rows[name] ?? []).values() }),
  });
const ship = {
  ownCharacters: [
    { id: "me", connected: true, shipId: "ship", localX: 0, localY: 0 },
  ],
  ownConstructionInstances: [
    {
      ...{ id: "ship", revision: 1n },
      documentJson: JSON.stringify({ prefab: { document: doc, catalog } }),
    },
  ],
};
const grant = (rights: number) => ({
  ...{ id: "g", issuedByYou: false, granteeId: "me", shipId: "ship" },
  ...{ duty: "crew", rights },
});

test("the owner and the crew read every part of the ship, a stranger reads none", () => {
  const owner = readShip(world({ ...ship, ownShips: [{ id: "ship" }] }))!;
  expect(owner.parts.map((p) => p.id).sort()).toEqual(
    doc.mounts.map((m) => `mount:${m.id}`).sort(),
  );
  // Equal parts are told apart by their place.
  expect(new Set(owner.parts.map((p) => p.name + p.place)).size).toBe(
    doc.mounts.length,
  );
  // No switch and no repair where the server offers none.
  expect(owner.parts.filter((p) => p.switch || p.repair)).toEqual([]);
  const crew = world({ ...ship, ownPassengerGrants: [grant(0xffff)] });
  expect(readShip(crew)?.parts).toHaveLength(owner.parts.length);
  expect(readShip(world(ship))).toBeUndefined();
});

test("a ship without power has one trouble, and a part that is gone cannot be switched", () => {
  const entry = {
    tone: "danger" as const,
    state: "No power",
    missing: ["No power arrives on its power line"],
    on: true,
  };
  expect(partState(entry, 1, false, true).tone).toBe("off");
  expect(partState(entry, 1, false).tone).toBe("danger");
  expect(partState(entry, 0.4, false, true).tone).toBe("danger");
  const gun = doc.mounts.find(
      (m) =>
        m.component.startsWith("autocannon") || m.component.startsWith("laser"),
    )!,
    read = readShip(
      world({
        ...ship,
        ownShips: [{ id: "ship" }],
        ownShipSwitches: [
          {
            shipId: "ship",
            mountId: gun.id,
            deviceId: "d",
            enabled: true,
            revision: 1n,
            atConsole: true,
          },
        ],
        ownShipComponentDamage: [
          {
            shipId: "ship",
            objectId: `mount:${gun.id}`,
            componentId: gun.component,
            hp: 0,
            state: "detached",
            performance: 0,
          },
        ],
      }),
    )!.parts.find((p) => p.id === `mount:${gun.id}`)!;
  expect(read).toMatchObject({ state: "Gone", switch: undefined });
});
