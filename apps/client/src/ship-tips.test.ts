import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { InteractionRow } from "@sidereal/net";
import type { BodyPose } from "@sidereal/sim/object-actions";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { readObjectTip } from "./object-tip";
import { prefabShipOf } from "./prefab-objects";
import {
  groundTips,
  helmObject,
  HELM_OBJECT,
  shipObjectBoxes,
  shipTips,
  spaceTips,
  type ShipTipsInput,
} from "./ship-tips";

const catalog = defaultPrefabComponentCatalog(),
  ship = prefabShipOf(
    JSON.stringify(
      prefabConstructionDocument(prefabById("fed.s.wren")!, catalog),
    ),
  )!,
  logic = shipLogicModel(ship.doc, ship.catalog)!,
  BUNK = "prefab:mount:bunk",
  box = shipObjectBoxes(ship).get(BUNK)!,
  at = { x: (box[0] + box[3]) / 2, y: (box[1] + box[4]) / 2 };
const seat = (placementId: string, more: Partial<InteractionRow> = {}) =>
  ({
    id: `row/${placementId}`,
    kind: "seat",
    placementId,
    assetId: "shipyard.equipment.crew-bunk",
    name: "Crew bunk SM",
    enabled: true,
    occupied: false,
    seatedByYou: false,
    reachable: true,
    localX: at.x,
    localY: at.y,
    revision: 3n,
    ...more,
  }) as InteractionRow;
const tips = (more: Partial<ShipTipsInput> = {}) =>
  shipTips({
    at,
    ship,
    interactions: [],
    containers: [],
    cargo: [],
    ground: [],
    machines: [],
    details: (id) => ({
      placementId: id,
      name: "Thing",
      category: "",
      stats: [],
      actions: [],
      distance: 9,
    }),
    ...more,
  });
const tipOf = (
  more: Partial<ShipTipsInput>,
  pose: BodyPose = "standing",
  ask: { selected?: string; pointer?: string } = {},
) =>
  readObjectTip({
    ...tips({ sits: pose === "seated" ? "seated" : undefined, ...more }),
    actor: { pose },
    at,
    facing: 0,
    ...ask,
  });
const says = (tip: ReturnType<typeof readObjectTip>) =>
  tip?.rows.map(({ label, why, key }) => [label, why ?? key]);

describe("a bed", () => {
  const bed = seat(BUNK),
    edges = [seat(`${BUNK}:edge-1`), seat(`${BUNK}:edge-2`)];
  it("is one object to lie in and to sit on, whichever place is nearest", () => {
    const { near } = tips({ interactions: [edges[0]!, bed, edges[1]!] });
    expect(near.map(({ id }) => id)).toEqual([BUNK]);
    expect(says(tipOf({ interactions: [edges[0]!, bed, edges[1]!] }))).toEqual([
      ["Lie down in CREW BUNK", "E"],
      ["Sit on CREW BUNK", "X"],
    ]);
  });
  it("keeps its other half free while somebody sits on one", () => {
    const tip = tipOf({
      interactions: [
        { ...bed, occupied: true },
        { ...edges[0]!, occupied: true },
        edges[1]!,
      ],
    })!;
    expect(says(tip)).toEqual([
      ["Lie down in CREW BUNK", "Taken"],
      ["Sit on CREW BUNK", "E"],
    ]);
    expect(tip.commands.get("sit")).toEqual({
      kind: "place",
      objectId: edges[1]!.id,
      action: "sit",
      revision: 3n,
    });
  });
  it("offers whoever lies in it the way up alone", () => {
    const tip = tipOf(
      { interactions: [{ ...bed, seatedByYou: true, occupied: true }] },
      "seated",
    )!;
    expect(tip.object.id).toBe(BUNK);
    expect(says(tip)).toEqual([["Stand up", "E"]]);
  });
});

describe("seated and at the helm", () => {
  const own = seat("prefab:socket:sofa", { seatedByYou: true, occupied: true }),
    chair = seat("chair", {
      name: "Chair",
      assetId: "x",
      reachable: false,
      localX: at.x + 0.9,
    }),
    lamp = seat("lamp", {
      name: "Lamp",
      kind: "light",
      localX: at.x + 0.9,
    });
  const interactions = [own, chair, lamp];
  it("cannot take the next chair, but can press the switch beside it", () => {
    expect(
      tipOf({ interactions }, "seated", { selected: "chair" })?.rows.map(
        ({ why, key }) => why ?? key,
      ),
    ).toEqual(["Stand up first", "E"]);
    const light = tipOf({ interactions }, "seated", { selected: "lamp" })!;
    expect(light.rows[0]).toMatchObject({ allowed: true, key: "E" });
    expect(light.commands.get("light:row/lamp")).toMatchObject({
      kind: "place",
      objectId: "row/lamp",
    });
  });
  it("offers the helm, says when it is taken, and the way out of it", () => {
    const helm = { ...at, taken: false };
    expect(says(tipOf({ helm }))).toEqual([["Take the helm", "E"]]);
    expect(
      says(
        tipOf({ helm: { ...helm, taken: true } }, "standing", {
          selected: HELM_OBJECT,
        }),
      ),
    ).toEqual([["Take the helm", "Taken"]]);
    const out = tipOf({ helm, sits: "helm" }, "helm")!;
    expect(says(out)).toEqual([["Leave the helm", "E"]]);
    expect(out.commands.get("leave-helm")).toEqual({ kind: "helm" });
  });
  it("offers the helm at the chair, when the ship has one before its console", () => {
    expect(helmObject(ship)).toBe(HELM_OBJECT);
    const plan = prefabById("fed.s.wren-plan")!;
    const chaired = prefabShipOf(
      JSON.stringify(prefabConstructionDocument(plan, catalog)),
    )!;
    const id = helmObject(chaired);
    expect(id).not.toBe(HELM_OBJECT);
    const [x0, y0, , x1, y1] = shipObjectBoxes(chaired).get(id)!;
    const helm = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, taken: false };
    expect(
      tips({ ship: chaired, at: helm, helm }).object(id)?.offers,
    ).toMatchObject([{ id: "helm" }]);
  });
});

describe("other things aboard", () => {
  it("offers what the details of an object can do, and moving it only by a click", () => {
    const tip = tipOf(
      {
        details: (id) => ({
          placementId: id,
          name: "Locker",
          category: "",
          stats: [],
          distance: 2.4,
          actions: [
            { id: "open-storage", label: "Open inventory", enabled: false },
            { id: "furnishing-move", label: "Move", enabled: true },
          ],
        }),
      },
      "standing",
      { selected: BUNK },
    )!;
    expect(says(tip)).toEqual([
      ["Open inventory", "Too far away"],
      ["Move", undefined],
    ]);
    expect(tip.commands.get("furnishing-move")).toEqual({
      kind: "object",
      action: "furnishing-move",
    });
  });
  it("writes the name of a thing in capitals behind the verb", () => {
    const crate = { id: "c", name: "Line crate", placedObjectId: "factory:c" };
    expect(says(tipOf({ containers: [crate] }))).toEqual([
      ["Open LINE CRATE", "E"],
    ]);
    const cell = { id: "g", definitionId: "power-cell", quantity: 3 };
    const floor = { localX: at.x, localY: at.y, elevationM: 0 };
    expect(
      groundTips([{ ...cell, ...floor, reachable: true }], at)[0]!.offers[0]!
        .label,
    ).toBe("Pick up POWER CELL");
  });
  it("picks up what lies on the floor", () => {
    const [item] = groundTips(
      [
        {
          id: "g",
          definitionId: "power-cell",
          quantity: 3,
          localX: at.x + 0.5,
          localY: at.y,
          elevationM: 0,
          reachable: true,
        },
      ],
      at,
    );
    expect(item).toMatchObject({ id: "ground:g" });
    expect(item!.name).toMatch(/×3$/);
    expect(says(tipOf({ ground: [] }))).toBeUndefined();
    expect(
      readObjectTip({
        near: [item!],
        object: () => undefined,
        actor: { pose: "standing" },
        at,
        facing: 0,
      })?.rows[0],
    ).toMatchObject({ allowed: true, key: "E" });
  });
});

describe("in space", () => {
  const panel = logic.panels.find(({ side }) => side === "exterior")!,
    still = { vx: 0, vy: 0, omega: 0 },
    pose = { ...still, x: 40, y: -20, heading: 0.7 },
    button = {
      kind: "ship-button",
      shipId: "other",
      deviceId: panel.deviceId,
      label: "Open outer door",
    } as never;
  const ask = (tip: ReturnType<typeof spaceTips>, pose: BodyPose = "space") =>
    readObjectTip({
      near: tip,
      object: () => undefined,
      actor: { pose },
      at: { x: 0, y: 0 },
      facing: 0,
    });
  it("stands at the button of a hull, also of another ship", () => {
    const home = { ...still, x: 0, y: 0, heading: 0 },
      same = spaceTips({ ship: pose, button, hull: { pose, logic } })[0]!,
      other = spaceTips({ ship: home, button, hull: { pose, logic } })[0]!;
    const mid = ({ box: b }: typeof same) => [
      (b[0] + b[3]) / 2,
      (b[1] + b[4]) / 2,
    ];
    expect(mid(same)[0]).toBeCloseTo(panel.surface[0]);
    expect(mid(same)[1]).toBeCloseTo(panel.surface[1]);
    expect(Math.hypot(mid(other)[0]! - 40, mid(other)[1]! + 20)).toBeCloseTo(
      Math.hypot(...panel.surface),
    );
    const tip = ask([same])!;
    expect(says(tip)).toEqual([["Open outer door", "E"]]);
    expect(tip.commands.get("button")).toEqual({
      kind: "button",
      shipId: "other",
      deviceId: panel.deviceId,
    });
  });
  it("offers the way into a station, or says what is wrong", () => {
    const hatch = (refusal?: string) =>
      ask(
        spaceTips({
          ship: { ...still, x: 0, y: 0, heading: 0 },
          hatch: {
            id: "N2",
            stationId: "s",
            name: "Airlock",
            label: "Go into Keystone",
            refusal,
            x: 2,
            y: 1,
          },
        }),
      );
    expect(says(hatch())).toEqual([["Go into Keystone", "E"]]);
    expect(says(hatch("Slow down first"))).toEqual([
      ["Go into Keystone", "Slow down first"],
    ]);
  });
});
