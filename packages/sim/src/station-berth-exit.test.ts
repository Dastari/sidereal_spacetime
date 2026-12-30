import { expect, it } from "vitest";
import { QUESTS } from "@sidereal/content/stories/quests";
import { canStartTalk, npcPlaces, type NpcPlace } from "./npc-places";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import {
  KEYSTONE_PLAN as plan,
  stationLinkOpening,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import type { DeckCollisionFrame } from "./construction-collision";
import { prefabEvaModel } from "./eva";
import { hatchBehind } from "./station-airlock";
import { berthPassages, withBerthPassages } from "./station-berth-floor";
import {
  berthFrame,
  collarFloor,
  fitBerth,
  shipDockProfile,
} from "./station-docking";
import { stationDeckFrame } from "./station-walk";
import {
  PINNED_STATION_PLANS,
  STATION_BODY_RADIUS_M as BODY_M,
  stationDockDeck,
  stationStructure,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "./station-structure";
import { senseStationDoors, type StationLive } from "./station-ways";
import { stationWaysOf, stationWaysPassages } from "./station-ways-passages";

/**
 * Nobody may be shut in between a moored ship and the station. From every hatch of every ship at every
 * berth of every station there is a way over the real floor, past covers, hull and furniture, to a door
 * that opens by itself for who stands there, and through it into the station. The same way leads back.
 */
const catalog = defaultPrefabComponentCatalog(),
  /** Room to spare on both sides of a body, so that the way is one that people see and take. */
  EASY_M = BODY_M + 0.1,
  FAR_M = 0.6,
  ROUND_M = 4;

/** How far each place in and round a room is from the nearest thing that stops a body. */
function clearance(
  frame: DeckCollisionFrame,
  [x0, y0, x1, y1]: StationRect,
  STEP_M = 0.05,
) {
  const left = x0 - ROUND_M,
    low = y0 - ROUND_M,
    wide = Math.ceil((x1 - x0 + 2 * ROUND_M) / STEP_M),
    high = Math.ceil((y1 - y0 + 2 * ROUND_M) / STEP_M),
    free = new Float32Array(wide * high).fill(FAR_M),
    cell = (at: number, from: number, count: number) =>
      Math.max(0, Math.min(count - 1, Math.round((at - from) / STEP_M)));
  for (const { a, b, halfWidthM } of frame.segments) {
    const reach = FAR_M + halfWidthM,
      [dx, dy] = [b[0] - a[0], b[1] - a[1]],
      long = dx * dx + dy * dy;
    if (
      Math.max(a[0], b[0]) + reach < left ||
      Math.min(a[0], b[0]) - reach > x1 + ROUND_M ||
      Math.max(a[1], b[1]) + reach < low ||
      Math.min(a[1], b[1]) - reach > y1 + ROUND_M
    )
      continue;
    const [i0, i1, j0, j1] = [
      cell(Math.min(a[0], b[0]) - reach, left, wide),
      cell(Math.max(a[0], b[0]) + reach, left, wide),
      cell(Math.min(a[1], b[1]) - reach, low, high),
      cell(Math.max(a[1], b[1]) + reach, low, high),
    ] as const;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = left + i * STEP_M - a[0],
          y = low + j * STEP_M - a[1],
          t = long && Math.max(0, Math.min(1, (x * dx + y * dy) / long)),
          away = Math.hypot(x - t * dx, y - t * dy) - halfWidthM;
        if (away < free[j * wide + i]!) free[j * wide + i] = away;
      }
  }
  return (starts: readonly StationPoint[], bodyM: number) => {
    const seen = new Uint8Array(wide * high),
      found: StationPoint[] = [],
      next: number[] = [],
      look = (i: number, j: number) => {
        if (i < 0 || j < 0 || i >= wide || j >= high) return;
        const at = j * wide + i;
        if (seen[at] || free[at]! < bodyM) return;
        seen[at] = 1;
        next.push(at);
        found.push([left + i * STEP_M, low + j * STEP_M]);
      };
    for (const [x, y] of starts) look(cell(x, left, wide), cell(y, low, high));
    while (next.length) {
      const at = next.pop()!,
        i = at % wide,
        j = (at - i) / wide;
      look(i + 1, j);
      look(i - 1, j);
      look(i, j + 1);
      look(i, j - 1);
    }
    return found;
  };
}
const withDoorsOpen = (open: (id: string) => boolean): StationLive =>
  ({
    door: (door: string) =>
      open(door)
        ? {
            open: true,
            from: 1,
            since: 0n,
            clearedAt: 0n,
            locked: false,
            refused: false,
          }
        : undefined,
    lift: () => undefined,
    gate: () => undefined,
  }) as StationLive;
const inside = ([x, y]: StationPoint, r: StationRect, padM = 0) =>
  x > r[0] - padM && x < r[2] + padM && y > r[1] - padM && y < r[3] + padM;

const ships = [...PREFAB_SHIPS, ...SHIP_PLANS, ...WATCH_SHIPS].map((doc) => ({
  id: doc.id,
  size: doc.sizeClass,
  model: prefabEvaModel(doc, catalog),
}));
/** Every station that ships come to. */
const stations = PINNED_STATION_PLANS.filter(
  ({ plan }) => plan.berths.length,
).map(({ plan }) => {
  const station = stationStructure(plan.id, plan.revision)!;
  return {
    plan,
    station,
    ways: stationWaysOf(station),
    deck: stationDockDeck(plan),
  };
});
const boxOf = (points: readonly StationPoint[]): StationRect => {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
/** Where a room of a turned wing lies on the station. */
const roomBox = (
  { plan }: CompiledStation,
  { wing, rect: [x0, y0, x1, y1] }: { wing: string; rect: StationRect },
) =>
  boxOf(
    (
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ] as StationPoint[]
    ).map((p) =>
      wingToStation(
        plan.wings.find(({ id }) => id === wing)!,
        p,
      ),
    ),
  );

const berths = stations.flatMap((hosted) =>
  hosted.plan.berths
    // No ship is held at a spacewalk hatch, and nobody walks off at a cargo berth.
    .filter(({ kind }) => kind !== "eva" && kind !== "cargo")
    .map((berth) => [hosted.plan.name, berth.id, hosted, berth] as const),
);
it.each(berths)(
  "%s: lets people walk from every ship at %s into the station",
  (_, __, { plan, station, ways }, berth) => {
    // From a pad people walk through the hangar below it.
    const room = plan.rooms.find(
        ({ id }) => id === (berth.hangar ?? berth.room),
      )!,
      { deck } = room,
      wing = plan.wings.find(({ id }) => id === room.wing)!,
      frame = berthFrame(plan, berth),
      pad = berth.kind === "pad",
      seen = new Set<string>();
    for (const { id, size, model } of ships) {
      const fitted = fitBerth(plan, berth.id, shipDockProfile(model, size));
      if (!fitted.ok) continue;
      const { fit } = fitted,
        { pose } = fit;
      // Many ships leave the same floor free.
      const key = JSON.stringify(
        pad
          ? [pose, model.hull, model.entries, fit.entryId]
          : [
              ...[fit.collarM, fit.shiftM],
              model.entries.find((e) => e.id === fit.entryId)!.clearHalfM,
            ],
      );
      if (seen.has(key)) continue;
      seen.add(key);
      const turn = ([x, y]: readonly [number, number]): StationPoint => [
          x * Math.cos(pose.heading) - y * Math.sin(pose.heading),
          x * Math.sin(pose.heading) + y * Math.cos(pose.heading),
        ],
        known = new Map<string, ReturnType<typeof clearance>>(),
        walk = (door?: string) => {
          let found = known.get(door ?? "");
          if (!found) {
            const passages = withBerthPassages(
              stationWaysPassages(
                station,
                withDoorsOpen((id) => id === door),
                door ? [door] : [],
                10n ** 9n,
              ),
              berthPassages(plan, [
                {
                  ...{ shipId: "ship", berthId: berth.id, pose, model },
                  ...{ kind: fit.kind, entryId: fit.entryId },
                  ...{ collarM: fit.collarM, shiftM: fit.shiftM, open: true },
                  openEntries: new Set(model.entries.map((e) => e.id)),
                },
              ]),
            );
            known.set(
              door ?? "",
              (found = clearance(
                stationDeckFrame(station, "s", deck, passages)!,
                pad
                  ? roomBox(station, room)
                  : boxOf([
                      ...collarFloor(frame, fit).flat(),
                      [pose.x, pose.y],
                    ]),
              )),
            );
          }
          return found;
        };
      for (const entry of model.entries) {
        // A tube, or the stairs on a pad, lead to one door of the ship.
        if (entry.id !== fit.entryId) continue;
        const hatch = turn(entry.hatch),
          out = turn(entry.normal),
          start: StationPoint = [
            pose.x + hatch[0] + out[0],
            pose.y + hatch[1] + out[1],
          ];
        // When the ship is gone, its collar still leads back to this hatch.
        if (!pad)
          expect(
            hatchBehind(plan, { deck, x: start[0], y: start[1] })?.id,
            id,
          ).toBe(berth.id);
        const floor = walk()([start], EASY_M),
          inStation = (points: readonly StationPoint[]) =>
            points.some(([x, y]) => {
              const at = station.roomAt(deck, x, y);
              return at && (pad ? at.id !== room.id : at.id === room.id);
            });
        const free =
          inStation(floor) ||
          [...ways.doorways.values()].some((way) => {
            const { door } = way;
            if (!pad || door.wing !== room.wing || door.deck !== deck)
              return false;
            if (door.a !== room.id && door.b !== room.id) return false;
            const local = floor.map((p) => stationToWing(wing, p)),
              front = local.findIndex(
                ([x, y]) =>
                  Math.hypot(
                    x - (way.a[0] + way.b[0]) / 2,
                    y - (way.a[1] + way.b[1]) / 2,
                  ) < 6 &&
                  senseStationDoors(ways, [
                    {
                      ...{ id: "p", wing: door.wing, deck, x, y },
                      ...{ link: "", staff: false },
                      hangar: (id: string) => id === berth.id,
                    },
                  ]).get(way.id)?.welcome,
              );
            if (front < 0) return false;
            let through = walk(way.id)([floor[front]!], EASY_M);
            if (way.pair)
              through = walk(way.pair)(
                through
                  .filter((p) =>
                    inside(stationToWing(wing, p), way.chamber!, -0.6),
                  )
                  .slice(0, 1),
                EASY_M,
              );
            return inStation(through);
          });
        expect(free, `${id} at ${berth.id}, hatch ${entry.id}`).toBe(true);
      }
    }
    expect(seen.size).toBeGreaterThan(0);
  },
  120_000,
);

it.each(stations.map((s) => [s.plan.name, s] as const))(
  "%s: leads on foot from the berths to every room that is open to everybody",
  (_, { plan, station, ways, deck: dock }) => {
    const wingOf = (id: string) => plan.wings.find((w) => w.id === id)!,
      open = new Set(
        [...ways.doorways.values()]
          .filter(({ staffOnly }) => !staffOnly)
          .map(({ id }) => id),
      ),
      passages = stationWaysPassages(
        station,
        withDoorsOpen((id) => open.has(id)),
        open,
        10n ** 9n,
      ),
      roomsOf = (deck: number) =>
        plan.rooms.filter((r) => r.deck === deck && r.kind !== "void"),
      floods = new Map(
        // A deck with nothing but the upper part of high rooms has no floor to walk on.
        [...station.decks.keys()]
          .filter((deck) => roomsOf(deck).length)
          .map((deck) => [
            deck,
            clearance(
              stationDeckFrame(station, "s", deck, passages)!,
              boxOf(
                roomsOf(deck).flatMap((room) => {
                  const [x0, y0, x1, y1] = roomBox(station, room);
                  return [
                    [x0, y0],
                    [x1, y1],
                  ] as StationPoint[];
                }),
              ),
              0.1,
            ),
          ]),
      ),
      reached = new Set<string>(),
      used = new Set<string>(),
      /** Stands before a stair or a lift. */
      front = (link: (typeof plan.links)[number], deck: number) => {
        const { a, b, side } = stationLinkOpening(link, deck)!,
          out = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] }[side];
        return wingToStation(wingOf(link.wing), [
          (a[0] + b[0]) / 2 + out[0]! * 0.7,
          (a[1] + b[1]) / 2 + out[1]! * 0.7,
        ]);
      },
      next: [number, StationPoint[]][] = [
        [
          dock,
          plan.berths
            .filter(({ kind }) => kind !== "cargo" && kind !== "pad")
            .map((berth) => {
              const { at, out } = berthFrame(plan, berth);
              return [at[0] - out[0] * 1.5, at[1] - out[1] * 1.5];
            }),
        ],
      ];
    // For each job, reach a place to talk without staff access, including
    // contacts at intermediate steps. A way to the room alone isn't enough.
    const contacts = new Set(
      Object.values(QUESTS)
        .filter((q) => !q.off)
        .flatMap((q) => [
          q.giver,
          ...("steps" in q
            ? q.steps.flatMap((step) =>
                step.kind === "talk" ? [step.person] : [],
              )
            : []),
        ])
        .filter((id) => id.startsWith(plan.id + ".")),
    );
    const waiting = new Map<string, Set<NpcPlace>>();
    for (const id of contacts) {
      const npc = npcPlaces(station).get(id);
      expect(npc, id).toBeDefined();
      for (const room of npc!.rooms) {
        if (!waiting.has(room)) waiting.set(room, new Set());
        waiting.get(room)!.add(npc!);
      }
    }
    while (next.length) {
      const [deck, starts] = next.pop()!,
        found = floods.get(deck)!(starts, EASY_M);
      for (const [x, y] of found) {
        const room = station.roomAt(deck, x, y);
        if (!room) continue;
        reached.add(room.id);
        const here = waiting.get(room.id);
        if (here)
          for (const npc of here)
            if (canStartTalk(npc, { deck, x, y, room: room.id })) {
              contacts.delete(npc.id);
              here.delete(npc);
            }
      }
      for (const link of plan.links) {
        if (used.has(link.id) || !stationLinkOpening(link, deck)) continue;
        const [x, y] = front(link, deck);
        if (!found.some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.2)) continue;
        used.add(link.id);
        for (const stop of link.stops)
          if (stop.deck !== deck && stationLinkOpening(link, stop.deck))
            next.push([stop.deck, [front(link, stop.deck)]]);
      }
    }
    expect([...contacts]).toEqual([]);
    expect(
      plan.rooms
        .filter((r) => r.access === "public" && r.kind !== "void")
        .map(({ id }) => id)
        .filter((id) => !reached.has(id)),
    ).toEqual([]);
  },
  120_000,
);

const { ways } = stations.find((s) => s.plan === plan)!;
it("opens the door of an airlock in front of which somebody stands, not the far one", () => {
  const near = (x: number, y: number) => [
    ...senseStationDoors(ways, [
      {
        ...{ id: "p", wing: "main", deck: -1, x, y, link: "", staff: false },
        hangar: (id: string) => id === "P1",
      },
    ]).keys(),
  ];
  expect(near(47, 17.4)).toEqual(["own-hangar-P1--way"]);
  expect(near(47, 21.6)).toEqual(["own-hangar-P1--way~b"]);
  // Beside the lock.
  expect(near(44.4, 20.4)).toEqual([]);
  expect(near(49.6, 20.4)).toEqual([]);
});

it("leads into a hangar through the near door of its airlock", () => {
  const all = stationWays(plan),
    lead = (at: StationPoint) =>
      stationGuide(
        all,
        { wing: "main", deck: -1, room: "hangar-way", at },
        "own-hangar-P1",
      )!.legs[0]!;
  for (const at of [
    [42, 24],
    [60, 24],
    [44, 19],
  ] as StationPoint[]) {
    const { lock, points } = lead(at);
    expect(lock).toEqual([47, 21]);
    // Straight in at the front, never through the side.
    expect(points.at(-2)![0]).toBe(47);
    expect(points.at(-2)![1]).toBeGreaterThan(21);
  }
  expect(lead([47, 19.5]).lock).toBeUndefined();
});
