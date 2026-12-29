import {
  stationLinkOpening,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import {
  PINNED_STATION_PLANS,
  wingToStation,
  STATION_BODY_RADIUS_M,
  stationDeckId,
  stationStructure,
} from "./station-structure";
import { OPPOSITE, rectSide, stationGantries } from "./gantry";
import { OUT } from "./station-rails";
import { createStationFooting } from "./station-ways-client";
import { stairAxis, stairLoadOf } from "./station-stairs";
import { walkableNear } from "./station-round-ways";
import { clearLine, seenFan, SIGHT, STANDING_M } from "./watch-sight";
import { beamAround, cameraEyes } from "./station-cameras";
import { BEAM_HEIGHT_M, castPrefabBeam } from "./prefab-beam";
import { castCharacterBeam, characterBeamTarget } from "./combat-damage";
import {
  castStationBeam,
  stationHeadroom,
  stationBeamModel,
  freeStationSpot,
  stationDeckFrame,
} from "./station-walk";
import {
  stationWaysOf,
  settleStationWalk,
  stationWaysPassages,
} from "./station-ways-passages";

it("a walker who brushes the side of any stair is in no wall when the deck changes (#2252)", () => {
  const shutIn: string[] = [];
  for (const { plan } of PINNED_STATION_PLANS) {
    const station = stationStructure(plan.id, plan.revision)!,
      still = () => undefined,
      live = { door: still, lift: still, gate: still },
      passages = stationWaysPassages(station, live, [], 0n);
    for (const stair of plan.links.filter((l) => l.kind === "stair")) {
      const wing = plan.wings.find((w) => w.id === stair.wing)!,
        [x0, y0, x1, y1] = stair.rect,
        alongY = stair.up === "n" || stair.up === "s",
        rise = { n: 1, e: 1, s: -1, w: -1 }[stair.up!],
        run = (alongY ? y1 - y0 : x1 - x0) - (stair.landing ?? 0),
        half =
          (rise > 0 ? (alongY ? y0 : x0) : alongY ? y1 : x1) + (rise * run) / 2,
        decks = stair.stops.map(({ deck }) => deck);
      const frame = (deck: number, [x, y]: StationPoint) =>
        stationDeckFrame(station, "s", deck, passages, { x, y }, stair.id)!;
      for (const deck of decks)
        for (const side of [-1, 1])
          for (let off = -0.35; off <= 0.36; off += 0.05) {
            const middle: StationPoint = alongY
                ? [(x0 + x1) / 2, half + off]
                : [half + off, (y0 + y1) / 2],
              from = wingToStation(wing, middle),
              to = wingToStation(wing, [
                middle[0] + (alongY ? side * 3 : 0),
                middle[1] + (alongY ? 0 : side * 3),
              ]),
              here = frame(deck, from),
              { position } = walkDeckCircle(
                here,
                { shipId: "s", deckId: here.deckId, position: from },
                [to[0] - from[0], to[1] - from[1]],
                STATION_BODY_RADIUS_M,
              );
            for (const other of decks) {
              const there = frame(other, [position[0], position[1]]);
              if (
                !canOccupyDeck(
                  there,
                  { shipId: "s", deckId: there.deckId, position },
                  STATION_BODY_RADIUS_M,
                )
              )
                shutIn.push(
                  `${plan.id} ${stair.id} ${deck} to ${other} at ${position}`,
                );
            }
          }
    }
  }
  expect(shutIn).toEqual([]);
});

it("nobody steps off a gantry stair into the wall beside it (#2252)", () => {
  const shutIn: string[] = [];
  for (const { plan } of PINNED_STATION_PLANS) {
    const station = stationStructure(plan.id, plan.revision)!,
      still = () => undefined,
      live = { door: still, lift: still, gate: still },
      passages = stationWaysPassages(station, live, [], 0n);
    for (const { gantry } of stationGantries(plan).values())
      for (const [i, { rect, up }] of gantry.stairs.entries()) {
        const wing = plan.wings.find((w) => w.id === gantry.wing)!,
          [a, b] = rectSide(rect, OPPOSITE[up]),
          [ux, uy] = OUT[OPPOSITE[up]];
        // From every place at the foot, one running step in every direction.
        for (let t = 0; t <= 1; t += 0.05)
          for (let n = 0; n < 32; n++) {
            const from = wingToStation(wing, [
                a[0] + (b[0] - a[0]) * t - ux * 0.02,
                a[1] + (b[1] - a[1]) * t - uy * 0.02,
              ]),
              frame = (at: StationPoint, link: string) =>
                stationDeckFrame(
                  station,
                  "s",
                  gantry.deck,
                  passages,
                  { x: at[0], y: at[1] },
                  link,
                )!,
              on = frame(from, gantry.id),
              body = (position: StationPoint) => ({
                ...{ shipId: "s", deckId: on.deckId, position },
              });
            if (!canOccupyDeck(on, body(from), STATION_BODY_RADIUS_M)) continue;
            const { position } = walkDeckCircle(
                on,
                body(from),
                [
                  0.336 * Math.cos((n * Math.PI) / 16),
                  0.336 * Math.sin((n * Math.PI) / 16),
                ],
                STATION_BODY_RADIUS_M,
              ),
              to: StationPoint = [position[0], position[1]],
              { linkId } = settleStationWalk(
                station,
                live,
                { deck: gantry.deck, x: to[0], y: to[1] },
                0n,
                gantry.id,
              );
            if (
              !canOccupyDeck(frame(to, linkId), body(to), STATION_BODY_RADIUS_M)
            )
              shutIn.push(`${plan.id} ${gantry.id} stair ${i} at ${to}`);
          }
      }
  }
  expect(shutIn).toEqual([]);
});

for (const { plan } of PINNED_STATION_PLANS) {
  for (const stair of plan.links.filter((l) => l.kind === "stair")) {
    it(`${plan.id}: a walker can climb ${stair.id} and go back down with local collision`, () => {
      const station = stationStructure(plan.id, plan.revision)!;
      const wing = plan.wings.find((w) => w.id === stair.wing)!;
      const floors = stair.stops.map((s) => s.deck);
      const lower = Math.min(...floors),
        upper = Math.max(...floors);
      const outside = (deck: number): StationPoint => {
        const { side, a, b } = stationLinkOpening(stair, deck)!;
        const [dx, dy] = (
          { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] } as const
        )[side];
        return [(a[0] + b[0]) / 2 + dx * 0.6, (a[1] + b[1]) / 2 + dy * 0.6];
      };
      const foot = outside(lower),
        top = outside(upper);
      const turn: StationPoint =
        stair.up === "w" || stair.up === "e"
          ? [top[0], foot[1]]
          : [foot[0], top[1]];
      const [sx, sy] = wingToStation(wing, foot);
      const live = {
        door: () => undefined,
        lift: () => undefined,
        gate: () => undefined,
      };
      const passages = stationWaysPassages(station, live, [], 0n);
      let at = { deck: lower, x: sx, y: sy, linkId: "", z: 0 };
      function walk(point: StationPoint) {
        const [tx, ty] = wingToStation(wing, point);
        for (let i = 0; i < 80; i++) {
          const { deck, x, y, linkId } = at;
          const frame = stationDeckFrame(
            station,
            "s",
            deck,
            passages,
            { x, y },
            linkId,
          )!;
          const start = {
            shipId: "s",
            deckId: frame.deckId,
            position: [x, y] as [number, number],
          };
          expect(
            canOccupyDeck(frame, start, STATION_BODY_RADIUS_M),
            JSON.stringify(at),
          ).toBe(true);
          const distance = Math.hypot(tx - x, ty - y);
          if (distance < 1e-6) return;
          const scale = Math.min(1, 0.24 / distance);
          const [nx, ny] = walkDeckCircle(
            frame,
            start,
            [(tx - x) * scale, (ty - y) * scale],
            STATION_BODY_RADIUS_M,
          ).position;
          at = {
            x: nx,
            y: ny,
            ...settleStationWalk(
              station,
              live,
              { deck, x: nx, y: ny },
              0n,
              linkId,
            ),
          };
        }
        throw new Error("Stopped at " + JSON.stringify(at));
      }
      walk(turn);
      walk(top);
      expect(at).toMatchObject({ deck: upper, linkId: "" });
      walk(turn);
      walk(foot);
      expect(at).toMatchObject({ deck: lower, linkId: "" });
    });
  }
}

it("every open flight has a second, level walk, with the same escape on the server and client", () => {
  const still = () => undefined,
    live = { door: still, lift: still, gate: still, openRows: [] };
  for (const { plan } of PINNED_STATION_PLANS) {
    const station = stationStructure(plan.id, plan.revision)!,
      ways = stationWaysOf(station),
      passages = stationWaysPassages(station, live, [], 0n);
    const gantries = [...ways.gantries.values()].flatMap(({ gantry: g }) =>
      g.stairs
        .filter((s) => g.heightM >= 3 && s.kind !== "ladder")
        .map((stair) => ({
          link: { ...stair, id: g.id, wing: g.wing },
          lower: g.deck,
          run: stairAxis(stair.rect, stair.up).run,
          rise: g.heightM,
        })),
    );
    for (const { link, lower: deck, run, rise } of [
      ...ways.stairs.values(),
      ...gantries,
    ]) {
      const wing = plan.wings.find((w) => w.id === link.wing)!,
        { point, width } = stairAxis(link.rect, link.up!);
      const foot = station.decks.get(deck)!.elevationM;
      const at = (s: number, t: number) => wingToStation(wing, point(s, t));
      let entered = 0;
      for (const side of [-1, 1]) {
        const fraction = ways.gantries.has(link.id) ? 0.99 : 0.7,
          s = run * fraction,
          from = at(s, width / 2 + side * (width / 2 + 0.55)),
          centre = at(s, width / 2);
        const client = createStationFooting();
        const body = (position: StationPoint) => ({
          shipId: "s",
          deckId: stationDeckId("s", deck),
          position,
        });
        let here = from;
        const local = () =>
          stationDeckFrame(station, "s", deck, passages, {
            x: here[0],
            y: here[1],
          })!;
        // Some rails stand flush against a room wall.
        if (!canOccupyDeck(local(), body(here), STATION_BODY_RADIUS_M))
          continue;
        const walk = (to: StationPoint) => {
          for (let i = 0; i < 40; i++) {
            const [x, y] = here,
              dist = Math.hypot(to[0] - x, to[1] - y),
              scale = Math.min(1, 0.24 / dist);
            const accepted = settleStationWalk(
              station,
              live,
              { deck, x, y },
              0n,
            );
            expect(accepted).toEqual({ deck, linkId: "", z: foot });
            expect(
              client.settle(station, live, "v", accepted, { x, y }, 0n),
            ).toEqual(accepted);
            if (dist < 1e-6) return true;
            const delta: [number, number] = [
              (to[0] - x) * scale,
              (to[1] - y) * scale,
            ];
            const move = (frame: ReturnType<typeof local>) =>
              walkDeckCircle(frame, body(here), delta, STATION_BODY_RADIUS_M)
                .position;
            const next = move(local());
            expect(move(client.frame(station, "s", live, 0n, 0.05)!)).toEqual(
              next,
            );
            here = [next[0], next[1]];
            if (Math.hypot(x - here[0], y - here[1]) < 1e-6) return false;
          }
          return false;
        };
        const room = local();
        const straight = walkDeckCircle(
          {
            ...room,
            segments: room.segments.filter(
              (s) =>
                !s.id.includes("under:") && !s.id.includes("gantry:" + link.id),
            ),
          },
          body(here),
          [centre[0] - here[0], centre[1] - here[1]],
          STATION_BODY_RADIUS_M,
        );
        const open =
          Math.hypot(
            straight.position[0] - centre[0],
            straight.position[1] - centre[1],
          ) < 1e-5;
        const reached = walk(centre);
        if (open) expect(reached, link.id + " side " + side).toBe(true);
        if (reached) {
          entered++;
          expect(
            freeStationSpot(station, "s", deck, passages, {
              x: here[0],
              y: here[1],
            }),
          ).toEqual({ x: here[0], y: here[1] });
          expect(
            settleStationWalk(
              station,
              live,
              { deck, x: here[0], y: here[1] },
              0n,
              link.id,
            ).z,
          ).toBeCloseTo(foot + rise * fraction);
          // A late row within the lag window keeps predicted footing, while a
          // server correction after LAG_S is accepted in either direction.
          const above = { deck, linkId: link.id };
          const shown = { x: here[0], y: here[1] };
          client.settle(station, live, "climber", above, shown, 0n);
          expect(
            client.settle(
              station,
              live,
              "climber",
              { deck, linkId: "" },
              shown,
              0n,
              0.5,
            ).linkId,
          ).toBe(link.id);
          expect(
            client.settle(
              station,
              live,
              "climber",
              { deck, linkId: "" },
              shown,
              0n,
              1.5,
            ).linkId,
          ).toBe("");
          expect(
            client.settle(station, live, "climber", above, shown, 0n, 2.0)
              .linkId,
          ).toBe(link.id);
          expect(walk(at(0, width / 2))).toBe(false);
          expect(walk(centre)).toBe(true);
        }
        expect(walk(from)).toBe(true);
      }
      expect(entered, link.id).toBeGreaterThan(0);
    }
  }
});

it("crouching, standing and carrying a crate need successively more room, but only metal stops a ray", () => {
  const station = stationStructure("keystone", 3)!,
    here = (y: number) => ({ deck: 2, x: 118, y });
  for (const [load, inside, outside] of [
    ["crouched", 66, 67],
    ["standing", 67, 68.2],
    ["loaded", 68.2, 69],
  ] as const) {
    expect(stationHeadroom(station, here(inside), load)).toBe(false);
    expect(stationHeadroom(station, here(outside), load)).toBe(true);
  }
  // A station worker already underneath can start their walk out here.
  expect(walkableNear(station, 2, [118, 70], [122, 70])).toEqual([118, 70]);
  const model = stationBeamModel(station, 2, { doors: new Set() })!;
  const ray = (y: number, slope = 0) =>
    castPrefabBeam(model, [121, y], -Math.PI / 2, 4, 1.3, slope);
  expect(clearLine(model, here(70), 1.3, here(70), 4.6)).toBe(false);
  expect(ray(70).kind).toBe("none");
  expect(ray(66).targetId).toMatch(/^stair:/);
  expect(ray(70, 0.75).targetId).toMatch(/^stair:/);
});

it("client and server share one clearance, beam and sight rule across stairs and gantries", () => {
  const station = stationStructure("keystone", 3)!,
    model1 = stationBeamModel(station, 1, { doors: new Set() })!,
    model2 = stationBeamModel(station, 2, { doors: new Set() })!,
    model3 = stationBeamModel(station, 3, { doors: new Set() })!;
  // Shared standing / crouched / loaded rule.
  const loadRows: readonly [Parameters<typeof stairLoadOf>[0], string][] = [
    [{}, "standing"],
    [{ crouched: true }, "crouched"],
    [{ crouched: true, aiming: true }, "standing"],
    [{ carryingCrate: true }, "loaded"],
    [{ carryingCrate: true, crouched: true }, "loaded"],
  ];
  for (const [state, expected] of loadRows)
    expect(stairLoadOf(state)).toBe(expected);

  // Structure & character shots: server and client call the same sim helpers.
  const beamRows: readonly {
    name: string;
    server: unknown;
    client: unknown;
    expected: unknown;
  }[] = [
    {
      name: "under high steps is clear",
      server: castStationBeam(model2, [121, 70], -Math.PI / 2, 4, 0, 0, 0).kind,
      client: castStationBeam(model2, [121, 70], -Math.PI / 2, 4, 0, 0, 0).kind,
      expected: "none",
    },
    {
      name: "low steps block level shot",
      server: castStationBeam(model2, [121, 66], -Math.PI / 2, 4, 0, 0, 0).kind,
      client: castStationBeam(model2, [121, 66], -Math.PI / 2, 4, 0, 0, 0).kind,
      expected: "object",
    },
    {
      name: "upper-half stair on deck 3 stays above closed floor (same as pre-PR)",
      server: castStationBeam(model3, [118, 69], 0, 10, 2.75, 5, 0).kind,
      client: castStationBeam(
        model3,
        [118, 69],
        0,
        10,
        2.75 + BEAM_HEIGHT_M - BEAM_HEIGHT_M,
        5,
        0,
      ).kind,
      expected: "none",
    },
    {
      name: "level shot under stair misses climber on lower steps",
      server: castCharacterBeam(
        [118, 64],
        0,
        10,
        [characterBeamTarget("c", 118, 67, 1.7, 2.2, 0, 0)],
        0.3,
        0,
      ),
      client: castCharacterBeam(
        [118, 64],
        0,
        10,
        [characterBeamTarget("c", 118, 67, 1.7, 2.2, 0, 0)],
        0.3,
        0,
      ),
      expected: undefined,
    },
    {
      name: "planar beam (rise undefined) ignores vertical bounds symmetrically",
      server: castCharacterBeam(
        [118, 64],
        0,
        10,
        [{ id: "low", x: 118, y: 67, topM: -0.65, bottomM: -2.4 }],
        0.3,
        undefined,
      )?.id,
      client: castCharacterBeam(
        [118, 64],
        0,
        10,
        [{ id: "low", x: 118, y: 67, topM: -0.65, bottomM: -2.4 }],
        0.3,
        0,
      ),
      expected: undefined,
    },
  ];
  for (const row of beamRows) {
    if (row.name.startsWith("planar")) {
      expect(row.server, row.name).toBe("low");
      expect(row.client, row.name).toBeUndefined();
    } else {
      expect(row.server, row.name).toEqual(row.expected);
      expect(row.client, row.name).toEqual(row.server);
    }
  }
  // Upper deck has no negative-height stair cover; gantry floor blocks vertical sight.
  expect(model3.groups).toBeUndefined();
  expect(
    clearLine(model1, { x: 118, y: 44 }, 1.6, { x: 118, y: 44 }, 4.6),
  ).toBe(false);
  // Camera cone never marks a spot safe that clearLine sees (cam-lounge-1 under l5-stair-12).
  const cam = cameraEyes(station).get("cam-lounge-1")!;
  const near = beamAround(model2, cam.x, cam.y, SIGHT.camera.rangeM);
  const from = cam.yaw - cam.swing - SIGHT.camera.halfAngle,
    to = cam.yaw + cam.swing + SIGHT.camera.halfAngle,
    rays = 64,
    steps = 32,
    rangeM = SIGHT.camera.rangeM;
  const fan = seenFan(
    near,
    { x: cam.x, y: cam.y, eyeM: SIGHT.camera.eyeM },
    { from, to, rays, steps, rangeM },
    STANDING_M,
  );
  let falseSafe = 0;
  for (let r = 0; r < rays; r++) {
    const a = from + ((to - from) * r) / (rays - 1);
    for (let s = 0; s < steps; s++) {
      if (fan[r * steps + s] !== 0) continue;
      const d = ((s + 0.5) * rangeM) / steps;
      if (
        clearLine(
          near,
          cam,
          SIGHT.camera.eyeM,
          { x: cam.x + Math.sin(a) * d, y: cam.y + Math.cos(a) * d },
          STANDING_M,
        )
      )
        falseSafe++;
    }
  }
  expect(falseSafe).toBe(0);
});
