import { expect, it, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import type { SceneState } from "@sidereal/render";
import { muffled } from "@sidereal/render/game-sound";
import { createFloor } from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import {
  createLiveLines,
  type FactoryLineRow,
} from "@sidereal/sim/factory-line-client";
import { LINE_DESIGNS } from "@sidereal/sim/factory-line-designs";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createGameAudio } from "./game-audio";
import { createWorldSound } from "./game-audio-events";
import {
  createSoundPaths,
  stationSoundPlan,
  type SoundGap,
} from "@sidereal/sim/sound-path";
import { shipSoundPlan } from "./ship-sound-plan";

/** Three rooms of 10 m in a row along x: a door at x = 10, an arch at x = 20,
 * and a store in the corner behind both that only a wall separates from the first. */
const gap = (id: string, a: string, b: string, x: number, door = true) =>
  ({ id, rooms: [a, b], x0: x, x1: x, y0: 4, y1: 6, door }) satisfies SoundGap;
const row = createSoundPaths({
  gaps: [gap("door", "a", "b", 10), gap("arch", "b", "c", 20, false)],
  roomAt: (_deck, x, y) =>
    y < 0 || y > 10 || x < 0 || x >= 30 ? undefined : "abc"[Math.floor(x / 10)],
});

it("lets a sound through an open door and holds it back behind a shut one", () => {
  let shut = 0;
  row.listen({ deck: 0, x: 5, y: 5 }, () => shut);
  expect(row.from(6, 8)).toEqual({
    ...{ metres: Math.hypot(1, 3), shut: 0 },
    ...{ x: 6, y: 8 },
  });
  // Open: as if nothing were there, and it comes from the doorway.
  expect(row.from(15, 5)).toEqual({ metres: 10, shut: 0, x: 10, y: 5 });
  expect(row.from(25, 5)).toEqual({ metres: 20, shut: 0, x: 10, y: 5 });
  shut = 1;
  row.listen({ deck: 0, x: 5, y: 5 }, () => shut);
  expect(row.from(15, 5)).toMatchObject({ metres: 10, shut: 1 });
  expect(row.from(25, 5)).toMatchObject({ metres: 20, shut: 1 });
  // It opens up with the leaves.
  const steps = [1, 0.75, 0.5, 0.25, 0].map((now) => {
    row.listen({ deck: 0, x: 5, y: 5 }, () => now);
    return muffled(row.from(15, 5)!.shut);
  });
  for (let i = 1; i < steps.length; i++) {
    expect(steps[i].gain).toBeGreaterThan(steps[i - 1].gain);
    expect(steps[i].cutoff).toBeGreaterThan(steps[i - 1].cutoff);
  }
  expect(steps[0].gain).toBeCloseTo(0.38);
  expect(steps[0].cutoff).toBeLessThan(800);
  expect(steps.at(-1)!.gain).toBe(1);
  expect(muffled(Infinity).gain).toBe(0);
  // The leaves themselves are heard clearly on both sides.
  row.listen({ deck: 0, x: 5, y: 5 }, () => 1);
  expect(row.door("door")).toMatchObject({ metres: 5, shut: 0 });
  // A mark in the wall between two rooms belongs to the nearer side.
  expect(row.from(10.1, 1)!.shut).toBe(1);
  expect(row.from(10.1, 1, 0, { reach: 0.3 })!.shut).toBe(0);
  expect(row.from(40, 5)).toBeUndefined();
});

it("works the ways out only after a step or a moving door, and only when needed", () => {
  const { station, paths } = keystone();
  let shut = 1;
  const at = { deck: 1, x: 0, y: 0 };
  const factory = station.rooms.get("factory")!;
  const [x0, y0] = factory.polygon[0];
  Object.assign(at, { deck: factory.deck, x: x0 + 2, y: y0 + 2 });
  const spots = [...station.rooms.values()].slice(0, 60).map((r) => ({
    deck: r.deck,
    x: r.polygon.reduce((n, p) => n + p[0], 0) / r.polygon.length,
    y: r.polygon.reduce((n, p) => n + p[1], 0) / r.polygon.length,
  }));
  const before = paths.solves();
  for (let frame = 0; frame < 200; frame++) paths.listen(at, () => shut);
  expect(paths.solves()).toBe(before);
  const all = () => spots.forEach((s) => paths.from(s.x, s.y, s.deck));
  for (let frame = 0; frame < 200; frame++) {
    paths.listen(at, () => shut);
    all();
  }
  expect(paths.solves()).toBe(before + 1);
  shut = 0;
  paths.listen(at, () => shut);
  all();
  expect(paths.solves()).toBe(before + 2);
});

function keystone() {
  const station = stationStructure("keystone", 3)!;
  return { station, paths: createSoundPaths(stationSoundPlan(station)) };
}
it("joins the decks of the real station by its stairs and holes in the floor", () => {
  const { station, paths } = keystone();
  const { gaps } = stationSoundPlan(station);
  expect(gaps.filter((g) => g.climb).length).toBeGreaterThan(2);
  for (const { rooms, id } of gaps)
    for (const room of rooms)
      expect(station.rooms.has(room) || room.startsWith("joint:"), id).toBe(
        true,
      );
  // Under a hole nothing is in the way, elsewhere the floor is.
  const hole = gaps.find((g) => g.id.includes(">"))!;
  const upper = station.rooms.get(hole.rooms[0])!,
    lower = station.rooms.get(hole.rooms[1])!;
  const x = (hole.x0 + hole.x1) / 2,
    y = (hole.y0 + hole.y1) / 2;
  paths.listen({ deck: upper.deck, x, y }, () => 1);
  expect(paths.from(x, y, lower.deck, { room: lower.id })).toMatchObject({
    shut: 0,
    metres: station.plan.deckPitchM,
  });
});

// A live ship has new ids for its doorways, unlike the plan it was built from.
const prefab = {
  doc: prefabById("fed.s.wren")!,
  catalog: defaultPrefabComponentCatalog(),
};
const cabin = {
  prefab,
  deckId: PREFAB_DECK_ID,
  documentJson: JSON.stringify(
    prefabConstructionDocument(prefab.doc, prefab.catalog),
  ).replaceAll('"opening-', '"live-'),
};
const toShip = prefabToShipMetres(prefab.doc);

it("knows the doors of a ship by their place and opens them by the drawn rules", () => {
  const plan = shipSoundPlan(cabin)!;
  const doors = plan.gaps.filter((g) => g.door);
  expect(doors.length).toBeGreaterThan(2);
  const automatic = doors.find(
    (g) =>
      plan.shut(g, { bodies: [], logic: new Map([["d-hold", true]]) }) === 1,
  )!;
  const { x, y } = plan.spots.get(automatic.id)!;
  expect(plan.shut(automatic, { bodies: [{ x: x + 1.6, y }] })).toBe(0);
  expect(plan.shut(automatic, { bodies: [{ x: x + 1.8, y }] })).toBe(1);
  // Ship logic has the last word, whoever stands there.
  const hold = plan.gaps.find((g) => g.id === plan.spots.get("d-hold")!.gap)!;
  const at = plan.spots.get("d-hold")!;
  const logic = (open: boolean) => new Map([["d-hold", open]]);
  expect(plan.shut(hold, { bodies: [at], logic: logic(false) })).toBe(1);
  expect(plan.shut(hold, { bodies: [], logic: logic(true) })).toBe(0);
  expect(
    plan.shut(hold, {
      ...{ bodies: [], logic: logic(true) },
      fields: new Set(["d-hold"]),
    }),
  ).toBe(1);
  expect(
    plan.shut(hold, {
      bodies: [],
      constructionDoors: [{ openingId: hold.id, fraction: 0.25 }],
    }),
  ).toBe(0.75);
});

const mate = (localX: number, localY: number) =>
  ({
    ...{ id: "mate", localX, localY, elevation: 0.1875 },
    ...{ seated: false, dead: false, sprinting: false },
  }) as NonNullable<SceneState["crewmates"]>[number];
function aboard() {
  const play = vi.fn(),
    weapon = vi.fn(),
    update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), play, weapon, update });
  const plan = shipSoundPlan(cabin)!;
  const hold = plan.spots.get("d-hold")!;
  const box = plan.gaps.find((g) => g.id === hold.gap)!;
  // Two metres before and behind the door of the hold.
  const [ax, ay] = box.x0 === box.x1 ? [2, 0] : [0, 2];
  const here = { x: hold.x - ax, y: hold.y - ay },
    there = { x: hold.x + ax, y: hold.y + ay };
  const state = (open: boolean, more: Partial<SceneState> = {}) =>
    ({
      ...{ heading: 0, x: 0, y: 0, inspect: false, grid: false },
      ...{ interior: true, selfCharacterId: "me", mountShipId: "ship" },
      ...{ localX: here.x, localY: here.y },
      shipLogic: { doors: new Map([["d-hold", open]]), panels: new Map() },
      ...more,
    }) as SceneState;
  const see = (s: SceneState) => tick(s, { cruise: false, cabin });
  return { tick, see, state, play, weapon, update, here, there };
}

it("dulls a gun, steps and the hit on a wall behind the shut door of the hold", () => {
  const { tick, see, state, weapon, play, there, here } = aboard();
  const shot = (kind: "shot" | "impact", at = there) => {
    weapon.mockClear();
    tick.weaponEvent({
      ...{ kind, profile: "ballistic.rifle", characterId: "mate", ...at },
      surface: "metal",
    } as Parameters<typeof tick.weaponEvent>[0]);
    return weapon.mock.lastCall![1];
  };
  see(state(false));
  expect(shot("shot")).toMatchObject({ muffle: 1, distance: 4 });
  expect(shot("shot", here)).toMatchObject({ muffle: 0, distance: 0 });
  see(state(true));
  expect(shot("shot")).toMatchObject({ muffle: 0, distance: 4 });
  // The door is heard at the door.
  expect(play).toHaveBeenLastCalledWith(
    ...["door-open", 0.75 * (1 / (1 + 2 / 8)), expect.any(Number), 0, 1],
    { muffle: 0 },
  );
  // Outside the hull a gun is silent, but its hit rings through.
  const [ox, oy] = toShip([500, 500]);
  expect(shot("shot", { x: ox, y: oy }).muffle).toBe(Infinity);
  expect(shot("impact", { x: ox, y: oy }).muffle).toBe(2);
  // Steps of somebody the server shows; nobody else makes any.
  for (const open of [false, true]) {
    play.mockClear();
    for (let i = 0; i < 4; i++)
      see(state(open, { crewmates: [mate(there.x + 0.3 * (i % 2), there.y)] }));
    const steps = play.mock.calls.filter(([cue]) => cue === "step");
    expect(steps).not.toHaveLength(0);
    expect(steps[0][5]).toEqual({
      muffle: open ? 0 : 1,
      who: "mate",
      contact: {
        object: "rubber",
        surface: "deckplate",
        running: false,
        wet: false,
        kg: 6,
        speedMps: 1.4,
      },
    });
  }
  play.mockClear();
  for (let i = 0; i < 4; i++) see(state(false));
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["door-close"]);
});

it("hears nothing through space, and only touch carries on the hull", () => {
  const { tick, see, state, weapon, there } = aboard();
  const eva = {
    ...{ forward: 0, strafe: 0, turn: 0, walking: false, cycling: false },
    ...{ localHeading: 0, phase: "free" },
  } as NonNullable<SceneState["eva"]>;
  const shot = () => {
    tick.weaponEvent({
      ...{ kind: "shot", profile: "ballistic.rifle", characterId: "mate" },
      ...there,
    });
    return weapon.mock.lastCall![1].muffle;
  };
  see(state(false, { eva, interior: false }));
  expect(shot()).toBe(Infinity);
  see(state(false, { eva: { ...eva, phase: "maglocked" }, interior: false }));
  // The suit's own dull path takes it from here.
  expect(shot()).toBe(0);
});

it("runs the machines of a line, dull once their room is shut and the server is silent", () => {
  const { tick, see, state, update, there } = aboard();
  const [design] = LINE_DESIGNS;
  const catalog = manufacturingCatalog();
  const floor = createFloor(catalog, design.layout, design.orders, {
    ore: {
      ...{ stock: { "iron-ore": 1200 }, capacity: 1200 },
      lanes: [["iron-ore"], ["iron-ore"]],
    },
    goods: { stock: {}, capacity: 1200 },
  });
  const [smelter] = design.layout.machines;
  const line: FactoryLineRow = {
    ...{ id: "l", instanceId: "ship", deckId: "deck" },
    ...{ designId: design.id, name: design.name },
    // Its middle stands in the hold.
    x: there.x - (design.layout.bounds.x0 + design.layout.bounds.x1) / 2,
    y: there.y - (design.layout.bounds.y0 + design.layout.bounds.y1) / 2,
    layoutJson: JSON.stringify(design.layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(floor.state.bins),
    ...{ savedMicros: 1_000_000n, cratesJson: "{}", mayOrder: false },
  };
  const mix = () => update.mock.lastCall![0];
  // Never seen: a visitor is not told that something runs in there.
  see(state(false));
  expect(mix().machines).toBeUndefined();
  see(state(true, { factoryLines: [line] }));
  const live = createLiveLines(catalog);
  live.update([line], 1000, 0);
  tick.factoryMoment(live.update([line], 21_000, 1));
  const { machines, belts } = mix();
  expect(machines).toHaveLength(design.layout.machines.length);
  expect(machines[0]).toMatchObject({
    ...{ id: `l#${smelter.id}`, facility: smelter.facility },
    state: "working",
  });
  expect(belts.length).toBe(design.layout.pieces.length);
  expect(belts[0]).toMatchObject({ state: "running" });
  // The door shuts and the row goes: it runs on behind it.
  see(state(false, { factoryLines: [] }));
  expect(mix().machines[0].state).toBe("working");
  // With the door open again and still no row, it is really gone.
  see(state(true, { factoryLines: [] }));
  expect(mix().machines).toEqual([]);
  // And another ship starts from nothing.
  see(state(true, { factoryLines: [line] }));
  see(state(false, { mountShipId: "other", factoryLines: [] }));
  expect(mix().machines).toBeUndefined();
});

it("uses glass only on a snub canopy and hears the ship's drone bay once per change", () => {
  const { tick, state, play } = aboard();
  const fighter = {
    doc: prefabById("fed.xs.fighter-plan")!,
    catalog: prefab.catalog,
  };
  const room = {
    ...cabin,
    prefab: fighter,
    documentJson: JSON.stringify(
      prefabConstructionDocument(fighter.doc, fighter.catalog),
    ),
  };
  const frame = (open: boolean) =>
    tick(
      state(false, {
        shipLogic: { doors: new Map([["canopy", open]]), panels: new Map() },
      }),
      { cruise: false, cabin: room },
    );
  frame(false);
  frame(true);
  frame(true);
  frame(false);
  tick.bayMoment("other", true);
  tick.bayMoment("ship", false);
  tick.bayMoment("ship", true);
  tick.bayMoment("ship", true);
  tick.bayMoment("ship", false);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "glass-door-open",
    "glass-door-close",
    "hatch",
    "builder-clamp",
  ]);
  play.mockClear();
  tick(state(false, { eva: { phase: "free" } as SceneState["eva"] }), {
    cruise: false,
  });
  play.mockClear();
  tick.bayMoment("ship", false);
  tick.bayMoment("ship", true);
  expect(play).not.toHaveBeenCalled();
});
