import { describe, expect, it } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import {
  stationPlanErrors,
  TUMBE_PLAN,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  stationServicesErrors,
  TUMBE_SERVICES,
} from "@sidereal/content/station-services";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import { canOccupyDeck } from "./construction-collision";
import { prefabEvaModel } from "./eva";
import { fitBerth, shipDockProfile } from "./station-docking";
import { stationFloor } from "./station-floor-signs";
import { stationPosts } from "./station-posts";
import { roundBlocked } from "./station-round-ways";
import { allStationSeats, SEAT_REACH_M } from "./station-seats";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
} from "./station-power";
import { stationStructure, wingToStation } from "./station-structure";
import { stationDeckFrame } from "./station-walk";

/** The outpost at the wild gate: small, but everything in it works. */
const station = stationStructure(TUMBE_PLAN.id, TUMBE_PLAN.revision)!,
  { plan } = station,
  wing = (id: string) => plan.wings.find((w) => w.id === id)!,
  belowLift = wingToStation(wing("pad"), [62, 19]).map(
    (v) => Math.round(v * 4) / 4,
  ) as StationPoint;

/** Everywhere a person gets to on foot on a deck, every door open: from the first berth, and below
 * from the lift to the hangars. */
function onFoot(deck = 2) {
  const doors = { doors: new Set(plan.doors.map(({ id }) => id)) },
    STEP = 0.25,
    seen = new Set<string>(),
    todo: StationPoint[] = [deck === 2 ? [18, 22.5] : belowLift];
  while (todo.length) {
    const [x, y] = todo.pop()!,
      key = `${x},${y}`;
    if (seen.has(key)) continue;
    const frame = stationDeckFrame(station, "s", deck, doors, { x, y });
    if (
      !frame ||
      !canOccupyDeck(
        frame,
        { shipId: "s", deckId: frame.deckId, position: [x, y] },
        0.3,
      )
    )
      continue;
    seen.add(key);
    todo.push([x + STEP, y], [x - STEP, y], [x, y + STEP], [x, y - STEP]);
  }
  return ([x, y]: readonly [number, number], slack = 0.5) => {
    const [i, j] = [x, y].map((v) => Math.round(v / STEP)) as [number, number],
      n = Math.ceil(slack / STEP);
    for (let a = -n; a <= n; a++)
      for (let b = -n; b <= n; b++)
        if (seen.has(`${(i + a) * STEP},${(j + b) * STEP}`)) return true;
    return false;
  };
}

describe("the outpost Tumbe", () => {
  it("is a valid plan with valid services, signs included", () => {
    expect(stationPlanErrors(plan)).toEqual([]);
    expect(stationServicesErrors(plan, TUMBE_SERVICES)).toEqual([]);
    expect(stationFloor(plan, station.furnish).lines.length).toBeGreaterThan(0);
  });

  it("runs on its own reactor", () => {
    const net = compileStationPower(plan, TUMBE_SERVICES),
      power = solveStationPower(net, freshStationPower(net));
    expect(power.cooled).toBe(true);
    expect([...power.sections.values()].map(({ level }) => level)).toEqual(
      TUMBE_SERVICES.sections.map(() => "mains"),
    );
  });

  it("lets a person walk to both sides of every door, to every berth and counter", () => {
    const [reached, below] = [onFoot(), onFoot(-1)];
    for (const door of plan.doors) {
      if (door.kind === "window" || door.kind === "counter") continue;
      const [x, y] = door.at,
        across: StationPoint = door.axis === "x" ? [0, 1] : [1, 0];
      for (const side of [-1, 1])
        expect(
          (door.deck === 2 ? reached : below)(
            wingToStation(wing(door.wing), [
              x + across[0] * side,
              y + across[1] * side,
            ]),
          ),
          `${door.id} ${side}`,
        ).toBe(true);
    }
    for (const { id, room, kind, at, normal } of plan.berths) {
      if (kind === "pad") continue;
      const own = plan.rooms.find((r) => r.id === room)!.wing;
      expect(
        reached(
          wingToStation(wing(own), [
            at[0] - normal[0] * 1.2,
            at[1] - normal[1] * 1.2,
          ]),
        ),
        id,
      ).toBe(true);
    }
    // All the way round a ship in its hangar.
    for (const at of [
      [1.5, 20],
      [26, 1.6],
      [26, 38.4],
      [50, 20],
    ] as StationPoint[])
      expect(below(wingToStation(wing("pad"), at)), `${at}`).toBe(true);
    const shops = STATION_SHOPS.filter(({ planId }) => planId === plan.id);
    expect(shops).toHaveLength(2);
    for (const shop of shops)
      for (const desk of shopLayout(station, shop)!.desks)
        expect(reached(desk.at), desk.id).toBe(true);
  });

  it("lets a person get to every seat and bunk, and to the front of every store", () => {
    const [reached, below] = [onFoot(), onFoot(-1)],
      seats = [...allStationSeats(station)];
    expect(seats.length).toBeGreaterThan(40);
    for (const { id, spec, x, y } of seats)
      expect(reached([x, y], SEAT_REACH_M[spec.pose]), id).toBe(true);
    const stores = plan.rooms.flatMap(({ id, wing, deck }) =>
      (station.furnish!.rooms[id] ?? [])
        .filter(([piece]) =>
          /^(locker|cage|shelf|fridge|rack\.pallet)/.test(piece),
        )
        .map(([piece, x, y, , turnDeg]) => {
          const out = 0.4 - STATION_PIECES.get(piece)!.bounds[1],
            turn = (turnDeg * Math.PI) / 180;
          return {
            id: `${id}/${piece}`,
            deck,
            at: wingToStation(
              plan.wings.find((w) => w.id === wing)!,
              [x + Math.sin(turn) * out, y - Math.cos(turn) * out],
            ),
          };
        }),
    );
    expect(stores.length).toBeGreaterThan(15);
    for (const { id, deck, at } of stores)
      expect((deck === 2 ? reached : below)(at), id).toBe(true);
  });

  it("has people who go about, each to a seat of their own", () => {
    const rounds = stationPosts(plan).flatMap(({ round }) => round ?? []);
    expect(rounds).toHaveLength(3);
    for (const round of rounds)
      expect(roundBlocked(station, round), round.party).toBeUndefined();
    const seats = rounds.flatMap(({ stops }) =>
      stops.flatMap((stop) => ("seat" in stop ? [stop.seat] : [])),
    );
    expect(new Set(seats).size).toBe(seats.length);
  });

  it("tells those who leave the first berth the way to every trade", () => {
    const [sign] = stationSigns(plan).filter(({ room }) => room === "quay"),
      told = sign!.faces[0].rows.map(({ to }) => to.room);
    for (const room of ["hall", "workshop", "tanks", "pier"])
      expect(told).toContain(room);
  });

  it("takes small and medium ships on the pad and at the quay, and large ones at the pier", () => {
    const catalog = defaultPrefabComponentCatalog();
    for (const id of [
      "fed.m.wayfarer-plan",
      "ind.m.mule-plan",
      "rj.m.marauder-plan",
      "fed.s.wren-plan",
      "fed.l.albatross-plan",
      "rj.l.maw-plan",
    ]) {
      const doc = prefabById(id)!,
        profile = shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass);
      expect(
        plan.berths
          .filter((berth) => fitBerth(plan, berth.id, profile).ok)
          .map((berth) => berth.id),
        id,
      ).toEqual(doc.sizeClass === "L" ? ["T2"] : ["T1", "P1"]);
    }
  });
});
