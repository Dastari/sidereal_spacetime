import { expect, it } from "vitest";
import { DRONES } from "@sidereal/sim/drones";
import { callStationLift } from "@sidereal/sim/station-lift";
import { liftOf } from "@sidereal/sim/station-ways";
import { settleStationWalk } from "@sidereal/sim/station-ways-passages";
import { stationLiveOfRows } from "@sidereal/sim/station-ways-client";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { weaponFeelId } from "@sidereal/content/weapon-feel";
import { weaponSound } from "@sidereal/content/weapon-sound";
import { CREW_ITEMS } from "@sidereal/content/crew-items";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { SceneState } from "@sidereal/render";
import { muffled } from "@sidereal/render/game-sound";
import { createStationSounds } from "./station-sounds";

/** Keystone with one listener. Rows come from the server's own rules. */
function visit(deck: number, x: number, y: number) {
  const world = new StationWaysDouble();
  world.add("me", deck, x, y);
  const heard: { cue: string; at: number; level: number; rate: number }[] = [];
  const seconds = () => Number(world.now) / 1e6;
  const sounds = createStationSounds(
    (cue, level = 1, _pan, delay = 0, rate = 1, from) =>
      heard.push({
        ...{ cue, at: seconds() + delay, rate },
        level: level * muffled(from?.muffle).gain,
      }),
    () => 0,
    seconds,
  );
  const listen = () => {
    const { x, y, deck } = world.people.get("me")!,
      live = stationLiveOfRows(world.rows()),
      { station, now } = world,
      feet = settleStationWalk(station, live, { deck, x, y }, now);
    return sounds.moment({
      ...{ station, live, now, x, y },
      deck: feet.deck,
      linkId: feet.linkId,
    });
  };
  const scene = (more: Partial<SceneState> = {}) => {
    const me = world.people.get("me")!;
    return {
      localX: me.x,
      localY: me.y,
      stationWays: { visit: "v", deck: me.deck, ...world.rows() },
      ...more,
    } as SceneState;
  };
  return { world, heard, listen, sounds, scene, seconds };
}

it("opens and shuts each kind of door once, for as long as its leaves run", () => {
  const seen = new Set<string>();
  const { ways } = new StationWaysDouble();
  for (const way of ways.doorways.values()) {
    const { kind } = way.door;
    if (seen.has(kind) || way.pair || kind === "blast") continue;
    seen.add(kind);
    const along = way.axis === 0 ? [0, 1] : [1, 0],
      cx = (way.a[0] + way.b[0]) / 2,
      cy = (way.a[1] + way.b[1]) / 2,
      { world, heard, listen } = visit(
        way.door.deck,
        cx + along[0]! * 1.2,
        cy + along[1]! * 1.2,
      );
    // As staff, so that every door of the plan opens.
    const { deck, x, y } = world.people.get("me")!;
    world.people.delete("me");
    world.step();
    world.add("me", deck, x, y, true);
    for (let i = 0; i < 60; i++) (world.step(), listen());
    expect(
      heard.map((h) => h.cue),
      kind,
    ).toEqual([
      expect.stringMatching(/^(glass|station|cargo)-door-open$/) as string,
    ]);
    const row = world.doors.get(way.id)!;
    expect(heard[0]!.at - Number(row.since) / 1e6, kind).toBeLessThan(0.06);
    expect(heard[0]!.level).toBeGreaterThan(0.7);
  }
  expect([...seen].sort()).toEqual(["cargo", "glass", "sliding", "staff"]);
});

it("says nothing for a door that was already open, and says it when it turns", () => {
  const { world, heard, listen } = visit(2, 130, 80);
  const [id, way] = [...world.ways.doorways].find(
    ([, w]) => w.door.kind === "sliding" && w.door.deck === 2,
  )!;
  const me = world.people.get("me")!;
  world.people.set("me", { ...me, x: way.a[0], y: way.a[1] });
  const door = {
    ...{ open: true, from: 0, clearedAt: 0n, locked: false, refused: false },
    since: world.now - 9_000_000n,
  };
  world.doors.set(id, door);
  listen();
  expect(heard).toEqual([]);
  world.doors.set(id, { ...door, open: false, from: 1, since: world.now });
  listen();
  listen();
  world.doors.set(id, {
    ...door,
    open: false,
    since: world.now,
    refused: true,
  });
  listen();
  listen();
  expect(heard.map((h) => h.cue)).toEqual([
    "station-door-close",
    "door-refused",
  ]);
});

it("is quieter behind a wall and silent far away", () => {
  const level = (deck: number, x: number, y: number) => {
    const { world, heard, listen } = visit(deck, x, y);
    const [id, way] = [...world.ways.doorways].find(
      ([, w]) => w.door.kind === "blast",
    )!;
    const cx = (way.a[0] + way.b[0]) / 2,
      cy = (way.a[1] + way.b[1]) / 2;
    const me = world.people.get("me")!;
    world.people.set("me", {
      ...me,
      deck: way.door.deck + deck,
      x: cx + x,
      y: cy + y,
    });
    world.doors.set(id, {
      ...{ open: true, from: 0, clearedAt: 0n, locked: false, refused: false },
      since: world.now,
    });
    listen();
    return heard.find((h) => h.cue === "blast-door-open")?.level ?? 0;
  };
  const near = level(0, 1, 1);
  expect(near).toBeGreaterThan(0.7);
  const { ways } = new StationWaysDouble(),
    blast = [...ways.doorways.values()].find((w) => w.door.kind === "blast")!;
  const other = blast.door.deck === 2 ? -1 : 1;
  expect(level(other, 1, 1)).toBeLessThan(near * 0.4);
  expect(level(0, 60, 0)).toBe(0);
});

it("opens up what stands behind a door while its leaves run", () => {
  const { ways } = new StationWaysDouble();
  const [id, way] = [...ways.doorways].find(
    ([, w]) => w.door.kind === "cargo" && !w.pair,
  )!;
  const x = (way.a[0] + way.b[0]) / 2,
    y = (way.a[1] + way.b[1]) / 2,
    [ax, ay] = way.axis === 0 ? [0, 1] : [1, 0];
  const { world, listen, sounds, scene } = visit(
    ...[way.door.deck, x + ax * 4, y + ay * 4],
  );
  const drone = {
    ...{ id: "d", droneType: "trooper", intent: "calm", deck: way.door.deck },
    ...{ x: x - ax * 4, y: y - ay * 4 },
  };
  const now = () =>
    sounds.update(scene({ drones: [drone] as unknown as SceneState["drones"] }))
      .loops![0]!.muffle!;
  const shut = { from: 0, clearedAt: 0n, locked: false, refused: false };
  listen();
  expect(now()).toBeCloseTo(1);
  world.doors.set(id, { ...shut, open: true, since: world.now });
  const heard = [];
  // The world has no wind of its own here: only the clock moves.
  for (let i = 0; i < 60; i++) {
    world.now += 50_000n;
    if (listen()) heard.push(now());
  }
  expect(heard.length).toBeGreaterThan(5);
  expect(heard).toEqual([...heard].sort((a, b) => b - a));
  expect(heard.at(-1)).toBe(0);
  // Once it stands open nothing asks for more work.
  expect(listen()).toBe(false);
});

it("runs the cabin under the rider and lands its stop on the arrival", () => {
  const { world, heard, listen, sounds, scene, seconds } = visit(3, 118, 92.4);
  const id = "l1-lift-2",
    shaft = world.ways.shafts.get(id)!;
  const call = (deck: number, inside: boolean) =>
    world.lifts.set(
      id,
      callStationLift(
        shaft.spec,
        liftOf(shaft, world.live),
        deck,
        inside,
        world.now,
      ),
    );
  const until = (ok: () => boolean) => {
    for (let i = 0; i < 1500; i++) {
      world.step();
      listen();
      if (ok()) return;
    }
    throw Error("never");
  };
  world.people.set("me", { ...world.people.get("me")!, y: 97 });
  call(3, false);
  until(() => world.lifts.get(id)!.phase === "open");
  world.add("me", 3, 118, 92.4);
  heard.length = 0;
  call(1, true);
  until(() => world.lifts.get(id)!.phase === "moving");
  expect(heard.map((h) => h.cue)).toEqual(["lift-doors-close"]);
  expect(sounds.update(scene()).loops).toMatchObject([
    { kind: "lift-cabin", distance: 0, level: 0.8 },
  ]);
  until(() => world.lifts.get(id)!.phase === "opening");
  const arrived = seconds();
  expect(sounds.update(scene()).loops).toEqual([]);
  expect(heard.map((h) => h.cue)).toEqual([
    "lift-doors-close",
    "cabin-stop",
    "lift-arrive",
    "lift-doors-open",
  ]);
  expect(Math.abs(heard[1]!.at + 0.64 - arrived)).toBeLessThan(0.11);
});

it("knows a stair by its steps, and forgets the station on leaving it", () => {
  const { world, listen, sounds, scene } = visit(2, 118, 61.5);
  listen();
  expect(sounds.onStair()).toBe(false);
  let steps = 0;
  world.walkTo("me", 118, 74, {
    each: () => (listen(), (steps += Number(sounds.onStair()))),
  });
  expect(steps).toBeGreaterThan(10);
  const { soon } = sounds.update(scene());
  expect(soon).toContain("grating");
  expect(soon).not.toContain("drone-alert");
  // Off the station everything is forgotten.
  expect(sounds.update(scene({ stationWays: undefined }))).toEqual({});
  expect(sounds.onStair()).toBe(false);
});

it("loads the sounds of the doors and lifts around the player", () => {
  const { listen, sounds, scene } = visit(3, 118, 97);
  expect(listen()).toBe(false);
  const { soon } = sounds.update(scene());
  expect(soon).toEqual(
    expect.arrayContaining(["lift-doors-open", "lift-arrive", "cabin-stop"]),
  );
  expect(soon!.length).toBeLessThan(15);
});

it("gives drones a bed, one warning for a pack, and a crash", () => {
  const { heard, sounds, scene, world } = visit(2, 130, 80);
  const row = {
    ...{ deck: 2, level: 1, yaw: 0, aim: 0, ducked: false, health: 1 },
    ...{
      maxHealth: 1,
      guard: 0,
      shotSequence: 0,
      hitSequence: 0,
      raysJson: "[]",
    },
  };
  const at = (types: string[], intent: string) =>
    types.map((droneType, i) => ({
      ...row,
      ...{ id: `d${i}`, droneType, intent, x: 134 + 4 * i, y: 80 },
    }));
  const pack = ["scout", "trooper", "brute", "sniper"];
  const tell = (types: string[], intent: string) => {
    world.now += 100_000n;
    return sounds.update(scene({ drones: at(types, intent) }));
  };
  // Those already there when the player arrives do not all speak up.
  tell([], "calm");
  const { loops, soon } = tell(pack, "calm");
  expect(heard).toEqual([]);
  expect(loops!.map((l) => l.kind)).toEqual([
    "drone-hover",
    "drone-hover",
    "drone-heavy",
    "drone-hover",
  ]);
  expect(soon).toContain("drone-alert");
  tell(pack, "aim");
  tell(pack, "aim");
  // The nearest of the pack, and the sniper always.
  expect(heard.map((h) => h.cue)).toEqual(["drone-alert", "drone-alert"]);
  heard.length = 0;
  expect(tell(pack.slice(0, 1), "dead").loops).toEqual([]);
  tell(pack.slice(0, 1), "dead");
  expect(heard.map((h) => h.cue)).toEqual(["drone-down"]);
  tell([], "calm");
  heard.length = 0;
  tell(["scout"], "wake");
  expect(heard.map((h) => h.cue)).toEqual(["drone-wake"]);
});

it("shoots with a weapon that has a look and a sound of its own", () => {
  for (const { name, weaponId } of Object.values(DRONES)) {
    const item = CREW_ITEMS.find(
      (i) => i.id === inventoryDefinition(weaponId)?.crewItemId,
    );
    expect(item && weaponFeelId(item, weaponId), name).toBeTruthy();
    expect(weaponSound(weaponId), name).toBeDefined();
  }
});
