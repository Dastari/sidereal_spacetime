import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { canOccupyDeck } from "./construction-collision";
import { prefabEvaModel } from "./eva";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabWalkFrame, prefabWalkRoute } from "./prefab-construction";
import {
  evaluateLogic,
  initialLogicStates,
  logicGraph,
  logicTimerOf,
  type LogicDeviceState,
} from "./ship-logic";
import { shipLogicModel } from "./ship-logic-model";
import { fitBerth, shipDockProfile } from "./station-docking";

const catalog = prefabComponentCatalogFor("ship-components-v1@4")!;
/** Ships whose doors were drawn, but had no controls before #527. */
const SHIPS = [
  { id: "ind.m.mule", hold: "bay", clearM: 4 },
  { id: "fed.m.crest", hold: "cargo", clearM: 2 },
  { id: "fed.m.meridian", hold: "cargo", clearM: 2 },
  { id: "rj.m.marauder", hold: "cargo", clearM: 2 },
] as const;

describe.each(SHIPS)("the hatches of $id work (#527)", (ship) => {
  const doc = prefabById(ship.id)!,
    model = shipLogicModel(doc, catalog)!,
    eva = prefabEvaModel(doc, catalog);

  it("is a valid design with two locks, four doors and six buttons", () => {
    expect(() => readShipPrefab(structuredClone(doc))).not.toThrow();
    expect(model.chambers).toHaveLength(2);
    expect(model.doors).toHaveLength(4);
    expect(model.panels).toHaveLength(6);
    expect(eva.entries.map(({ id, room }) => [id, room]).sort()).toEqual([
      ["cargo-door", ship.hold],
      ["lock", "lock"],
    ]);
  });

  it("lets nobody look from the hold into another room but through its door", () => {
    // A half or glazed wall round a lock would show an open room next to space.
    const [x0, y0, x1, y1] = doc.rooms.find(({ id }) => id === ship.hold)!.rect,
      on = ([x, y]: readonly number[]) =>
        x! >= x0 && x! <= x1 && y! >= y0 && y! <= y1;
    expect(
      doc.edges.filter(({ a, b }) => on(a) && on(b)).map(({ type }) => type),
    ).toEqual(["door.blast"]);
  });

  it("has every inside button within reach on foot, with room to stand", () => {
    const frame = prefabWalkFrame(doc, catalog),
      inside = model.panels.filter(({ side }) => side === "interior"),
      start = inside.find(({ deviceId }) => deviceId === "cargo-hall")!.front;
    expect(inside).toHaveLength(4);
    for (const { deviceId, front } of inside) {
      expect(
        canOccupyDeck(
          frame,
          { shipId: frame.shipId, deckId: frame.deckId, position: front },
          0.3,
        ),
        deviceId,
      ).toBe(true);
      const way = prefabWalkRoute(doc, catalog, start, front);
      expect(way.at(-1) ?? start, deviceId).toEqual(front);
    }
  });

  it.each(["cargo", "personnel"])(
    "opens the outer door of the %s lock only behind a shut inner one",
    (lock) => {
      const graph = logicGraph(doc.logic!),
        stored = new Map<string, LogicDeviceState>(initialLogicStates(graph)),
        blocked = new Set<string>(),
        fire = (device: string, kind: "press" | "timer", now: number) => {
          const result = evaluateLogic(
            graph,
            (id) => stored.get(id)!,
            { kind, device },
            { now, obstructed: (id) => blocked.has(id) },
          );
          for (const [id, state] of result.states) stored.set(id, state);
        },
        run = (now: number) => {
          for (const [id, state] of [...stored]) {
            const due = logicTimerOf(state);
            if (due && due <= now) fire(id, "timer", now);
          }
        },
        open = (door: string) => {
          const state = stored.get(`${lock}-${door}-actuator`)!;
          return state.kind === "door" && state.open;
        },
        doors = () => [open("inner"), open("outer")];
      expect(doors()).toEqual([true, false]);
      // Somebody in the doorway holds it all up.
      blocked.add(`${lock}-inner-actuator`);
      fire(`${lock}-inside`, "press", 0);
      run(5_000_000);
      expect(doors()).toEqual([true, false]);
      blocked.clear();
      run(5_200_000);
      expect(doors()).toEqual([false, false]);
      run(8_300_000);
      expect(doors()).toEqual([false, true]);
      // Back from the corridor, and out again from the hull.
      fire(`${lock}-hall`, "press", 9_000_000);
      expect(doors()).toEqual([false, false]);
      run(12_100_000);
      expect(doors()).toEqual([true, false]);
      fire(`${lock}-outside`, "press", 13_000_000);
      run(16_100_000);
      expect(doors()).toEqual([false, true]);
      // The other lock never moved.
      const other = lock === "cargo" ? "personnel" : "cargo";
      expect(stored.get(`${other}-outer-actuator`)).toMatchObject({
        open: false,
      });
    },
  );

  it("fits the cargo bay with its cargo door, and a collar with its airlock", () => {
    const profile = shipDockProfile(eva, doc.sizeClass),
      bay = fitBerth(plan, "C1", profile),
      collar = fitBerth(plan, "N2", profile);
    expect(bay).toMatchObject({ ok: true, fit: { entryId: "cargo-door" } });
    expect(collar).toMatchObject({ ok: true, fit: { entryId: "lock" } });
    expect(eva.entries.find(({ id }) => id === "cargo-door")).toMatchObject({
      componentId: `cargo-door.${ship.clearM}m`,
      airlock: false,
    });
  });
});
