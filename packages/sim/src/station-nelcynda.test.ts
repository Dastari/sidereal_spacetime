import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import { G } from "@sidereal/content/construction-grammar";
import { PREFAB_SHIPS, SHIP_PLANS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel, rotate } from "./eva";
import {
  assignBerth,
  berthOffers,
  fitBerth,
  shipDockProfile,
  type ShipDockProfile,
} from "./station-docking";
import { hatchFront, stationAirlocks } from "./station-airlock";
import { cameraEyes, cameraWatcher } from "./station-cameras";
import {
  inView,
  clearLine,
  SIGHT,
  STANDING_M,
  type Watcher,
} from "./watch-sight";
import { stationBeamModel } from "./station-walk";
import { whyNotInUse } from "./station-in-use";
import { it, expect } from "vitest";
import { canStartTalk, npcPlaces } from "./npc-places";
import {
  NELCYNDA_PLAN as plan,
  stationPlanErrors,
  NELCYNDA_V2,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  NELCYNDA_SERVICES as services,
  stationServicesErrors,
} from "@sidereal/content/station-services";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
} from "./station-power";
import {
  BERTH_HATCH_M,
  compileStation,
  furnishOf,
  wingToStation,
} from "./station-structure";
import { cameraDesks, stationPostPlace, stationPosts } from "./station-posts";
import { DRAFT_WALK_STEP_S, walkStationDraft } from "./draft-walk";
import { roundBlocked, searchRoundWays } from "./station-round-ways";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
it("powers two separate lift and hangar assemblies and both public counters", () => {
  const station = compileStation(plan, furnishOf(plan));
  expect(stationPlanErrors(plan)).toEqual([]);
  expect(stationServicesErrors(plan, services)).toEqual([]);
  const net = compileStationPower(plan, services);
  expect(
    [...solveStationPower(net, freshStationPower(net)).sections.values()].every(
      (s) => s.level === "mains",
    ),
  ).toBe(true);
  expect(
    plan.berths.filter((b) => b.kind === "pad").map((b) => b.hangar),
  ).toEqual(["own-hangar-P1", "own-hangar-P2"]);
  for (const id of ["outpost-trader", "freight"])
    expect(
      shopLayout(station, stationShop(id, plan.id)!)!.desks.length,
    ).toBeGreaterThan(0);
  for (const { round } of stationPosts(plan))
    if (round) expect(roundBlocked(station, round)).toBeUndefined();
});

it("is a short walk from both lifts to the counters, through doors that open by themselves", () => {
  const station = compileStation(plan, furnishOf(plan)),
    counter = (id: string) => {
      const { wing, desks } = shopLayout(station, stationShop(id, plan.id)!)!;
      return wingToStation(
        plan.wings.find((w) => w.id === wing)!,
        desks[0]!.at,
      );
    };
  for (const lobby of ["hangar-lobby", "hangar-lobby-east"])
    for (const shop of ["outpost-trader", "freight", "port-clinic"]) {
      const walk = walkStationDraft(station, lobby)!,
        found = searchRoundWays(
          station,
          2,
          [{ at: counter(shop), faceDeg: 0, minutes: 1 }],
          [walk.at.x, walk.at.y],
        );
      if (!("ways" in found)) throw Error(`no way from ${lobby} to ${shop}`);
      let steps = 0;
      for (const [x, y] of found.ways[0]!)
        for (let far = Infinity; far > 0.3 && steps < 2000; steps++) {
          const dx = x - walk.at.x,
            dy = y - walk.at.y;
          far = Math.hypot(dx, dy);
          walk.step([dx / far, dy / far]);
        }
      expect(steps * DRAFT_WALK_STEP_S, `${lobby} ${shop}`).toBeLessThan(30);
    }
});

it("leaves room to talk before everybody at a post, also with a bar in between", () => {
  const station = compileStation(plan, furnishOf(plan)),
    [x, y] = wingToStation(
      plan.wings.find((w) => w.id === "core")!,
      [21.5, 14.5],
    );
  for (const npc of npcPlaces(station).values()) {
    if (npc.shopId) continue;
    const [[a, b]] = npc.desks as [[number, number]],
      spots = [1.2, 1.7].flatMap((far) =>
        Array.from({ length: 8 }, (_, i): [number, number] => [
          a + Math.cos((i * Math.PI) / 4) * far,
          b + Math.sin((i * Math.PI) / 4) * far,
        ]),
      );
    const good = spots.filter(
      (at) =>
        canStartTalk(npc, {
          deck: npc.deck,
          x: at[0],
          y: at[1],
          room: station.roomAt(npc.deck, ...at)?.id,
        }) &&
        "ways" in
          searchRoundWays(
            station,
            npc.deck,
            [{ at, faceDeg: 0, minutes: 1 }],
            [x, y],
          ),
    );
    expect(good.length, npc.id).toBeGreaterThan(2);
  }
});

it("leaves the east approach clear for the large ships and a full-size XL hull", () => {
  const catalog = defaultPrefabComponentCatalog();
  const lane = plan.lanes.find((l) => l.id === "liners")!;
  const sizes = G.blueprintSizeClasses.XL.maxCells;
  const a = sizes[0] / 2,
    b = sizes[1] / 2;
  const full: ShipDockProfile = {
    shipClass: "XL",
    airlocks: [{ id: "port", hatch: [0, b], normal: [0, 1] }],
    hull: [
      [-a, -b],
      [-a, b],
      [a, b],
      [a, -b],
    ],
  };
  const check = (id: string, ship: ShipDockProfile) => {
    const fit = fitBerth(plan, "T2", ship);
    if (!fit.ok) throw Error(id + " " + fit.code);
    const { pose } = fit.fit;
    const points = [...ship.hull, ...(ship.outside ?? [])].map((p) =>
      rotate(p, pose.heading),
    );
    expect(Math.min(...points.map(([x]) => x + pose.x)), id).toBeGreaterThan(
      55,
    );
    // The strip extends outwards from the clamps, north of the rock and east of T1.
    expect(
      Math.max(...points.map(([, y]) => Math.abs(y + pose.y - 82))),
      id,
    ).toBeLessThan(lane.width / 2);
    const offers = (ids: string[]) =>
      berthOffers(plan, ship, { taken: new Set(), closed: new Set(ids) });
    expect(assignBerth(offers([]))).toBe("T2");
    expect(assignBerth(offers(["T2"]))).toBeUndefined();
  };
  check("XL", full);
  for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS]) {
    if (doc.sizeClass !== "L" && doc.sizeClass !== "XL") continue;
    check(doc.id, shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass));
  }
  expect(fitBerth(plan, "T2", { ...full, shipClass: "M" })).toMatchObject({
    ok: false,
    code: "kept-for-large",
  });
  expect(stationAirlocks(plan).map((b) => b.id)).toEqual(["EVA"]);
  expect(fitBerth(plan, "EVA", full)).toMatchObject({
    ok: false,
    code: "no-such-berth",
  });
});

it("keeps both entrances in view and an ordinary walk from the public quay", () => {
  const station = compileStation(plan, furnishOf(plan));
  const beam = stationBeamModel(station, 2, {
    doors: new Set(),
    links: new Set(),
  })!;
  const heavy = stationPosts(plan).find((p) => p.id === "heavy-pier")!;
  const at = stationPostPlace(station, heavy)!;
  const guard: Watcher = {
    ...at,
    id: heavy.id,
    kind: "guard",
    yaw: -at.facing,
    own: {
      rangeM: heavy.watches!.seesM,
      halfAngle: (heavy.watches!.angleDeg * Math.PI) / 360,
    },
  };
  expect(cameraDesks(station).map((p) => p.id)).toContain("pier-desk");
  for (const hatch of plan.berths.filter((b) => b.room === "pier")) {
    const target = hatchFront(plan, hatch);
    const body = { x: target[0], y: target[1], shows: 1, heightM: STANDING_M };
    const sees = (eye: Watcher) =>
      inView(eye, body) > 0 &&
      clearLine(beam, eye, SIGHT[eye.kind].eyeM, body, body.heightM);
    expect(sees(guard), hatch.id).toBe(true);
    for (let ms = 0; ms < 10000; ms += 250)
      expect(
        [...cameraEyes(station).values()].some((c) =>
          sees(cameraWatcher(c, ms)),
        ),
        hatch.id,
      ).toBe(true);
    const walk = walkStationDraft(station, "pier")!;
    for (const goal of [target, [21.5, 28.5] as StationPoint]) {
      const found = searchRoundWays(
        station,
        2,
        [{ at: goal, faceDeg: 0, minutes: 1 }],
        [walk.at.x, walk.at.y],
      );
      if (!("ways" in found)) throw Error("No public route from " + hatch.id);
      let steps = 0;
      for (const [x, y] of found.ways[0]!) {
        while (steps++ < 2000) {
          const dx = x - walk.at.x,
            dy = y - walk.at.y,
            d = Math.hypot(dx, dy);
          if (d < 0.3) break;
          walk.step([dx / d, dy / d]);
        }
      }
      expect(
        Math.hypot(walk.at.x - goal[0], walk.at.y - goal[1]),
        hatch.id,
      ).toBeLessThan(0.4);
    }
  }
});

it("keeps occupied original berths and shops both ways and refuses to remove an occupied pier", () => {
  const old = compileStation(NELCYNDA_V2, furnishOf(NELCYNDA_V2)),
    now = compileStation(plan, furnishOf(plan));
  const use = {
    ships: old.plan.berths.map((b) => ({ name: b.id, berth: b.id })),
    people: [{ name: "Guest", deck: 2, x: 21.5, y: 28.5 }],
    outside: [],
    things: [],
    lines: [],
  };
  expect(whyNotInUse(old, now, use)).toBeUndefined();
  expect(whyNotInUse(now, old, use)).toBeUndefined();
  expect(
    whyNotInUse(now, old, {
      ...use,
      ships: [{ name: "Bastion", berth: "T2" }],
    }),
  ).toContain("Bastion");
  expect(
    whyNotInUse(now, old, {
      ...use,
      people: [{ name: "Guest", deck: 2, x: 46, y: 82 }],
    }),
  ).toBeTruthy();
  expect(cameraEyes(old).size).toBe(0);
  expect(
    stationPosts(old.plan).every((p) => stationPosts(plan).includes(p)),
  ).toBe(true);
  for (const id of ["outpost-trader", "freight", "port-clinic"]) {
    const shop = stationShop(id, plan.id)!;
    expect(shopLayout(now, shop)!.desks).toEqual(shopLayout(old, shop)!.desks);
  }
});

it("leaves both faces of the pier door frames and their recesses clear", () => {
  const furnish = furnishOf(plan)!;
  const openings = [
    ...plan.doors
      .filter((d) => d.b.startsWith("pier"))
      .map((d) => ({ ...d, rooms: [d.a, d.b] })),
    ...plan.berths
      .filter((b) => b.room === "pier")
      .map((b) => ({
        ...b,
        axis: b.normal[0] ? "y" : "x",
        width: BERTH_HATCH_M,
        rooms: [b.room],
      })),
  ];
  for (const { id, at, axis, width, rooms } of openings) {
    const along = axis === "x" ? 0 : 1,
      across = axis === "x" ? 1 : 0;
    for (const room of rooms)
      for (const [piece, x, y, , turn] of furnish.rooms[room]!) {
        const [x0, y0, , x1, y1] = STATION_PIECES.get(piece)!.bounds;
        const corners = [x0, x1].flatMap((u) =>
          [y0, y1].map((v) => {
            const [dx, dy] = rotate([u, v], (turn * Math.PI) / 180);
            return [x + dx - at[0], y + dy - at[1]] as StationPoint;
          }),
        );
        const reaches = (i: 0 | 1, d: number) =>
          Math.min(...corners.map((q) => q[i])) < d &&
          Math.max(...corners.map((q) => q[i])) > -d;
        expect(
          reaches(across, 0.5) && reaches(along, width / 2 + 0.25),
          id + " " + piece,
        ).toBe(false);
      }
  }
});
