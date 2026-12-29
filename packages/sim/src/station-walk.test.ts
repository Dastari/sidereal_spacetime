import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { prefabEvaModel, rotate } from "./eva";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { berthPassages, type BerthedShip } from "./station-berth-floor";
import { fitBerth, shipDockProfile } from "./station-docking";
import { padStairs, padStand } from "./station-pad";
import {
  CLOSED_PASSAGES,
  STATION_BODY_RADIUS_M as radius,
  stationStructure,
  withStationObstacles,
  type CompiledStation,
  type StationPassages,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { stationWaysPassages } from "./station-ways-passages";

const station = stationStructure(plan.id, plan.revision)!;

// One frame for each step, as on the server. A second run with a new deck
// object on each step builds every cell from scratch.
function trace(
  from: StationPoint,
  delta: StationPoint,
  ways: StationPassages,
  deck = 2,
  world: CompiledStation = station,
) {
  function record(cold: boolean) {
    let position = from;
    const steps = [];
    for (let i = 0; i < 32; i++) {
      const model = cold
        ? {
            ...world,
            decks: new Map(world.decks).set(deck, {
              ...world.decks.get(deck)!,
            }),
          }
        : world;
      const frame = stationDeckFrame(model, "s", deck, ways, {
        x: position[0],
        y: position[1],
      })!;
      const start = { shipId: "s", deckId: frame.deckId, position };
      if (!canOccupyDeck(frame, start, radius))
        throw Error("Walker entered a wall");
      const step = walkDeckCircle(frame, start, delta, radius);
      steps.push(step);
      position = step.position;
    }
    return { position, steps };
  }
  const warm = record(false);
  expect(warm).toStrictEqual(record(true));
  return warm.position;
}

it("checks a sliding door again on the very step it shuts", () => {
  let open = true;
  const ways = stationWaysPassages(
    station,
    {
      door: () => ({
        open,
        from: Number(open),
        since: 0n,
        clearedAt: 0n,
        locked: false,
        refused: false,
      }),
      lift: () => undefined,
      gate: () => undefined,
    },
    [],
    10_000_000n,
  );
  const cross = () => trace([134, 63], [0, -0.18], ways)[1];
  const first = cross();
  expect(first).toBeLessThan(60);
  open = false;
  expect(cross()).toBeGreaterThan(60);
  open = true;
  expect(cross()).toBe(first);
});

it("keeps a newly installed belt solid and clears its old footprint at once", () => {
  let installed = false;
  const ways = withStationObstacles(CLOSED_PASSAGES, () =>
    installed
      ? [
          {
            id: "belt",
            definitionId: "belt",
            runs: true,
            vertices: [
              [132, 71],
              [136, 71],
              [136, 72],
              [132, 72],
            ],
          },
        ]
      : [],
  );
  const walk = () => trace([134, 70], [0, 0.1], ways)[1];
  const first = walk();
  expect(first).toBeGreaterThan(72);
  installed = true;
  expect(walk()).toBeLessThan(71);
  installed = false;
  expect(walk()).toBe(first);
});

it("does not carry a wall across a plan revision even when a deck is reused", () => {
  const deck = { ...station.decks.get(2)! };
  const world = { ...station, decks: new Map(station.decks).set(2, deck) };
  const walk = () => trace([134, 70], [0, 0.1], CLOSED_PASSAGES, 2, world)[1];
  expect(walk()).toBeGreaterThan(72);
  deck.walls = [
    ...deck.walls,
    { ...deck.walls[0]!, id: "new", a: [132, 71], b: [136, 71] },
  ];
  world.plan = { ...world.plan, revision: world.plan.revision + 1 };
  expect(walk()).toBeLessThan(71);
});

it("updates the walking surface as a ship arrives on its pad and rises again", () => {
  const doc = prefabById("fed.s.wren")!;
  const model = prefabEvaModel(
    doc,
    prefabComponentCatalogFor("ship-components-v1@4"),
  );
  const fit = fitBerth(plan, "P1", shipDockProfile(model, doc.sizeClass));
  if (!fit.ok) throw Error(fit.code);
  const door = model.entries.find((e) => e.id === fit.fit.entryId)!;
  const ship: BerthedShip = {
    ...fit.fit,
    shipId: "ship",
    model,
    open: true,
    openEntries: new Set([door.id]),
  };
  const stairs = padStairs(ship.pose, door, padStand(model));
  const [x, y] = rotate(door.normal, ship.pose.heading);
  const from: StationPoint = [stairs.top[0] + 3 * x, stairs.top[1] + 3 * y];
  const walk = (ships: BerthedShip[]) =>
    trace(
      from,
      [-x * 0.15, -y * 0.15],
      { doors: new Set(), extra: berthPassages(plan, ships).extra },
      -1,
    );
  const vacant = walk([]);
  const closed = walk([{ ...ship, open: false, openEntries: new Set() }]);
  expect(closed).not.toEqual(vacant);
  expect(walk([ship])).not.toEqual(closed);
  expect(walk([])).toEqual(vacant);
});
