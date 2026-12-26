import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { prefabEvaModel } from "./eva";
import {
  STATION_CHANNEL as C,
  channelMotion,
  channelOpen,
  channelStand,
  channelUnderDoor,
  channelState,
  enginesInMouth,
  shipsOverChannel,
  stationChannel,
  type ChannelShip,
} from "./station-channel";
import {
  STATION_DOCKING,
  bayFloor,
  berthFrame,
  fitBerth,
  shipDockProfile,
  type StationPose,
} from "./station-docking";
import {
  berthBoarding,
  berthPassages,
  withBerthPassages,
  type BerthedShip,
} from "./station-berth-floor";
import { stationDeckFrame } from "./station-walk";
import {
  CLOSED_PASSAGES,
  STATION_BODY_RADIUS_M as R,
  compileStation,
  stationDeckId,
  stationDockDeck,
} from "./station-structure";

const bays = plan.berths.filter((berth) => stationChannel(plan, berth)),
  catalog = defaultPrefabComponentCatalog(),
  ships = [...PREFAB_SHIPS, ...SHIP_PLANS, ...WATCH_SHIPS].map((doc) => {
    const model = prefabEvaModel(doc, catalog);
    return {
      id: doc.id,
      model,
      profile: shipDockProfile(model, doc.sizeClass),
    };
  }),
  cases = bays.flatMap((berth) =>
    ships.flatMap(({ id, model, profile }) => {
      const result = fitBerth(plan, berth.id, profile);
      return result.ok
        ? [
            {
              name: `${id} in ${berth.id}`,
              berth,
              model,
              pose: result.fit.pose,
            },
          ]
        : [];
    }),
  ),
  station = compileStation(plan),
  deck = stationDockDeck(plan);
type Case = (typeof cases)[number];

const stateOf = ({ berth, model, pose }: Case, change?: Partial<ChannelShip>) =>
  channelState(plan, {
    berthId: berth.id,
    ship: { pose, model, ahead: 0, bridge: 1, ...change },
  })!;
/** Points of the deck in the frame of a berth. */
const place = ({ berth }: Pick<Case, "berth">) => {
  const f = berthFrame(plan, berth);
  return {
    to: (u: number, v: number): StationPoint => [
      f.at[0] + f.along[0] * u - f.out[0] * v,
      f.at[1] + f.along[1] * u - f.out[1] * v,
    ],
    from: ([x, y]: StationPoint) => {
      const dx = x - f.at[0],
        dy = y - f.at[1];
      return [
        dx * f.along[0] + dy * f.along[1],
        -(dx * f.out[0] + dy * f.out[1]),
      ] as const;
    },
  };
};
const middleOf = (c: Case) => {
  const [x, y] = place(c).to(0, stationChannel(plan, c.berth)!.rows / 2);
  return { x, y };
};
/** The deck round a ship in a bay, as the server walks it. */
const frameOf = (c: Case, ship: ChannelShip, hull: boolean) =>
  stationDeckFrame(
    station,
    "s",
    deck,
    withBerthPassages(
      CLOSED_PASSAGES,
      berthPassages(plan, hull ? [berthed(c)] : [], undefined, [
        { berthId: c.berth.id, ship },
      ]),
    ),
    middleOf(c),
  )!;
const berthed = (c: Case): BerthedShip => ({
  shipId: "ship",
  berthId: c.berth.id,
  kind: "bay",
  collarM: 0,
  shiftM: 0,
  pose: c.pose,
  model: c.model,
  entryId: "",
  openEntries: new Set(c.model.entries.map(({ id }) => id)),
  open: true,
});
const at = (position: StationPoint) => ({
  shipId: "s",
  deckId: stationDeckId("s", deck),
  position: [...position] as [number, number],
});

it("gives every hangar a channel inside its walls, deeper than the lowest hull", () => {
  expect(bays.map(({ id }) => id).sort()).toEqual([
    "H1",
    "H2",
    "H3",
    "ORE",
    "REFIT",
  ]);
  expect(C.depthM).toBeGreaterThan(1.2);
  for (const berth of bays) {
    const [x0, y0, x1, y1] = bayFloor(plan, berth),
      { rect } = stationChannel(plan, berth)!;
    expect(rect[0]).toBeGreaterThanOrEqual(x0);
    expect(rect[1]).toBeGreaterThan(y0);
    expect(rect[2]).toBeLessThanOrEqual(x1);
    expect(rect[3]).toBeLessThan(y1);
  }
  // Nothing of the plan stands where the covers move.
  for (const fixture of plan.fixtures)
    expect(bays.some(({ room }) => room === fixture.room)).toBe(false);
});

it("opens the covers round the whole hull and nowhere else", () => {
  expect(cases.length).toBeGreaterThan(50);
  for (const c of cases) {
    const { gaps, channel } = stateOf(c),
      hull = c.model.hull.flatMap(({ outline }) =>
        outline.outer.map((p) => {
          const cos = Math.cos(c.pose.heading),
            sin = Math.sin(c.pose.heading);
          return place(c).from([
            c.pose.x + p[0] * cos - p[1] * sin,
            c.pose.y + p[0] * sin + p[1] * cos,
          ]);
        }),
      );
    for (const [u, v] of hull) {
      const [a, b] = gaps[Math.floor(v / C.rowM - 1e-6) + C.sillRows]!;
      // Up to the fixed floor at the walls.
      expect(a, c.name).toBeLessThanOrEqual(
        Math.max(channel.sides[0], u - C.leastM) + 1e-6,
      );
      expect(b, c.name).toBeGreaterThanOrEqual(
        Math.min(channel.sides[1], u + C.leastM) - 1e-6,
      );
    }
    for (const [a, b] of gaps) {
      expect(a).toBeGreaterThanOrEqual(channel.sides[0] - 1e-9);
      expect(b).toBeLessThanOrEqual(channel.sides[1] + 1e-9);
    }
    // Where no hull is, one can walk across.
    const last = Math.max(...hull.map(([, v]) => v));
    expect(gaps.slice(Math.ceil(last) + C.sillRows + 2).some(channelOpen)).toBe(
      false,
    );
  }
});

it("has a bridge to each hatch, and people walk from the room to every door", () => {
  for (const c of cases) {
    const ship = { pose: c.pose, model: c.model, ahead: 0, bridge: 1 },
      state = stateOf(c),
      frame = frameOf(c, ship, true),
      { to } = place(c),
      back = state.channel.rows + 0.6;
    // A door in the bow has none, and nobody steps out of it over the channel.
    const over = [{ berthId: c.berth.id, ship }],
      sideways = c.model.entries.filter(({ normal }) => !normal[1]);
    expect(sideways.length, c.name).toBeGreaterThan(0);
    expect(state.bridges.map((b) => b.entryId).sort(), c.name).toEqual(
      sideways.map(({ id }) => id).sort(),
    );
    for (const { id, normal } of c.model.entries)
      expect(channelUnderDoor(plan, over, c.berth.id, id), c.name).toBe(
        !!normal[1],
      );
    for (const bridge of state.bridges) {
      const sign = bridge.side ? 1 : -1,
        edges = state.gaps.map((gap) => gap[bridge.side] * sign),
        // Along the side wall, as near to it as a body can go.
        wall = state.channel.walls[bridge.side] * sign - R - 0.126,
        beside = Math.max(
          Math.max(...edges.slice(Math.floor(bridge.at))) + R - C.toeM + 0.005,
          Math.min(wall, bridge.from * sign + 0.6),
        );
      let position = to(sign * beside, back);
      expect(
        canOccupyDeck(frame, at(position), R),
        `${c.name} stands at the back beside ${bridge.entryId}`,
      ).toBe(true);
      const walk = (goal: StationPoint) => {
        for (let step = 0; step < 900; step++) {
          const dx = goal[0] - position[0],
            dy = goal[1] - position[1],
            left = Math.hypot(dx, dy);
          if (left < 0.02) return;
          const move = Math.min(0.2, left) / left;
          position = walkDeckCircle(
            frame,
            at(position),
            [dx * move, dy * move],
            R,
          ).position as [number, number];
        }
      };
      const [turn, door] = [
        to(sign * beside, bridge.at),
        to(bridge.to - sign * 0.6, bridge.at),
      ];
      walk(turn);
      expect(
        Math.hypot(turn[0] - position[0], turn[1] - position[1]),
        `${c.name} beside ${bridge.entryId}`,
      ).toBeLessThan(0.05);
      walk(door);
      expect(
        berthBoarding([berthed(c)], position, [
          door[0] - turn[0],
          door[1] - turn[1],
        ])?.entry.id,
        `${c.name} through ${bridge.entryId}`,
      ).toBe(bridge.entryId);
    }
  }
});

it("lets nobody step over the edge", () => {
  const c = cases.find(({ name }) => name === "fed.m.crest in H2")!,
    ship = { pose: c.pose, model: c.model, ahead: 0, bridge: 0 },
    frame = frameOf(c, ship, false),
    { to, from } = place(c),
    { gaps } = stateOf(c, { bridge: 0 });
  for (const side of [0, 1] as const)
    for (let v = 1; v < 30; v += 0.73) {
      let position = to(side ? 11 : -11, v);
      for (let i = 0; i < 80; i++)
        position = walkDeckCircle(
          frame,
          at(position),
          [
            to(0, v)[0] - to(side ? 1 : -1, v)[0],
            to(0, v)[1] - to(side ? 1 : -1, v)[1],
          ].map((d) => d * 0.2) as [number, number],
          R,
        ).position as [number, number];
      const [u, at_v] = from(position),
        gap = gaps[Math.floor(at_v) + C.sillRows]!;
      if (channelOpen(gap))
        expect(side ? u - gap[1] : gap[0] - u).toBeGreaterThan(
          R - C.toeM - 1e-3,
        );
    }
});

/** The way of a ship into its berth, its rest there and its way out. */
function* visit(c: Case, dt = 0.1): Generator<ChannelShip> {
  const f = berthFrame(plan, c.berth),
    pose = (d: number, side = 0): StationPose => ({
      x: c.pose.x + f.out[0] * d + f.along[0] * side,
      y: c.pose.y + f.out[1] * d + f.along[1] * side,
      heading: c.pose.heading + side * 0.02,
    }),
    ship = (p: StationPose, phase?: string, seconds = 0) => ({
      pose: p,
      model: c.model,
      ...channelMotion(phase, seconds),
    });
  const far = 80;
  // A pilot is not exactly on the line.
  for (let d = far; d > 0; d -= 3 * dt)
    yield ship(pose(d, Math.sin(d / 9) * Math.min(0.4, d / 40)));
  for (let t = 0; t < 4; t += dt) yield ship(c.pose, "docked", t);
  for (let t = 0; t < 3; t += dt) yield ship(c.pose, "releasing", t);
  for (let d = 0; d < far; d += 4 * dt) yield ship(pose(d));
}

it(
  "moves a crowd aside gently while a ship comes and goes",
  () =>
    every(
      [
        "fed.m.crest in H2",
        "cry.m.shard in ORE",
        "fed.m.wayfarer in H3",
        "fed.l.albatross-fleet in H1",
        "rj.l.maw-plan in REFIT",
      ],
      (name) => {
        const c = cases.find((x) => x.name === name)!,
          { to } = place(c),
          { channel } = stateOf(c),
          [wall0, wall1] = channel.walls,
          empty = stationDeckFrame(
            station,
            "s",
            deck,
            CLOSED_PASSAGES,
            middleOf(c),
          )!,
          crowd: StationPoint[] = [];
        for (let u = wall0 + 0.5; u < wall1 - 0.4; u += 1.7)
          for (let v = 0.6; v < channel.rows + 0.5; v += 2.3) {
            const spot = to(u, v);
            if (canOccupyDeck(empty, at(spot), R)) crowd.push(spot);
          }
        expect(crowd.length).toBeGreaterThan(80);
        let farthest = 0,
          n = 0;
        for (const ship of visit(c)) {
          const over = shipsOverChannel(plan, [
              { pose: ship.pose, model: c.model },
            ]).find(({ berthId }) => berthId === c.berth.id),
            state = channelState(plan, { berthId: c.berth.id, ship })!;
          // From far away nothing opens; the rule finds the bay before it has to.
          if (!over) {
            expect(state.gaps.some(channelOpen)).toBe(false);
            continue;
          }
          const frame = n++ % 10 ? undefined : frameOf(c, ship, false);
          crowd.forEach((from, i) => {
            const now = channelStand(plan, state, from, R);
            farthest = Math.max(
              farthest,
              Math.hypot(now[0] - from[0], now[1] - from[1]),
            );
            crowd[i] = now;
            if (frame && !canOccupyDeck(frame, at(now), R))
              expect.fail(
                `somebody is stuck at ${now} with the ship at ${ship.pose.x}`,
              );
          });
        }
        // In a tenth of a second the ship comes 0.3 m, and the edge of a cover with it. Only who is caught
        // between the hull and the wall steps back one whole cover.
        expect(farthest).toBeLessThan(1.05);
      },
    ),
  30_000,
);

it("keeps a hatch on the side where there is room in a narrow bay", () => {
  const wide = cases.find(({ name }) => name === "au.l.cathedral in REFIT")!,
    { bridges, channel } = stateOf(wide);
  expect(bridges.length).toBeGreaterThan(0);
  for (const { side, to } of bridges)
    expect(Math.abs(channel.walls[side] - to)).toBeGreaterThan(1.2);
  // Next to the airlock of the refit dock nothing stands in the way.
  for (const { berth, model, pose, name } of cases)
    if (berth.id === "REFIT") {
      const top = Math.max(
        ...model.hull.flatMap(({ outline }) =>
          outline.outer.map(
            ([x, y]) =>
              pose.y + x * Math.sin(pose.heading) + y * Math.cos(pose.heading),
          ),
        ),
      );
      expect(top, name).toBeLessThanOrEqual(
        51 - STATION_DOCKING.bayLockLeastM + 1e-6,
      );
    }
});

it("keeps things off the covers of every bay: they slide", () =>
  every(
    bays.map((berth) => [berth.id, berth] as const),
    (_, berth) => {
      const [x0, y0, x1, y1] = stationChannel(plan, berth)!.rect,
        over = (KEYSTONE_FURNISH.blockers[berth.room] ?? []).filter(
          ([x, y, w, d, , turn = 0]) => {
            const c = Math.abs(Math.cos((turn * Math.PI) / 180)),
              s = Math.abs(Math.sin((turn * Math.PI) / 180)),
              [half, deep] = [(w * c + d * s) / 2, (w * s + d * c) / 2];
            return (
              x + half > x0 + 0.05 &&
              x - half < x1 - 0.05 &&
              y + deep > y0 + 0.05 &&
              y - deep < y1 - 0.05
            );
          },
        );
      expect(over).toEqual([]);
    },
  ));

it("knows which engines stand in the field of the mouth, and where (#1305)", () => {
  const mouth = (name: string) => {
    const { berth, pose, model } = cases.find((c) => c.name === name)!;
    return {
      engines: enginesInMouth(plan, berth, { pose, model }),
      frame: berthFrame(plan, berth),
      pose,
      model,
    };
  };
  // Engines XL of the longest ship reach out of the refit bay; a small ship stands wholly inside.
  const maw = mouth("rj.l.maw-plan in REFIT");
  expect(maw.engines).toHaveLength(5);
  for (const { u, upM, halfWidthM, halfHeightM } of maw.engines) {
    expect(Math.abs(u) + halfWidthM).toBeLessThan(14);
    expect(upM - halfHeightM).toBeGreaterThan(-0.6);
  }
  expect(mouth("rj.s.jackal-plan in REFIT").engines).toEqual([]);
});
