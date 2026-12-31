import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createStationSounds } from "./station-sounds";
import type { DbConnection } from "@sidereal/net";
import type { PageScreenPlace } from "@sidereal/sim/page-screens";
import { chatInbox } from "./player-chat";
import { createWorkSounds } from "./train-audio";
import { expect, it, vi } from "vitest";
import type { SceneState, StationMoment } from "@sidereal/render";
import { createGameAudio, gameAudio } from "./game-audio";
import { createWorldSound } from "./game-audio-events";
import { createPortSounds, portBeds } from "./port-sounds";
import { glassCue, impactCue, plantRates } from "./soundscape";

const deck: SceneState = {
  heading: 0,
  x: 0,
  y: 0,
  localX: 0,
  localY: 0,
  inspect: false,
  grid: false,
  interior: true,
  selfCharacterId: "one",
  mountShipId: "ship",
};
it("follows the lamp in the occupied room, never replaying a sag on entry or after leaving", () => {
  const play = vi.fn(),
    port = createPortSounds(play);
  let share = 1;
  const moment = { lightOf: () => share };
  port.moment(moment, "hall", 0);
  expect(port.loops().map((x) => x.kind)).toEqual(["port-mains", "port-races"]);
  share = 0.4;
  port.moment(moment, "hall", 1);
  port.moment(moment, "hall", 1.5);
  expect(play).toHaveBeenCalledTimes(1);
  expect(port.loops()[0].rate).toBeLessThan(1);
  port.moment(moment, "plant", 2);
  expect(port.loops()[1].kind).toBe("port-fan");
  share = 1;
  port.moment(moment, "plant", 3);
  expect(play).toHaveBeenCalledTimes(2);
  port.moment(moment, "own-hangar-P2", 4);
  expect(port.loops()).toEqual([]);
  expect(portBeds("tanks", 0)[1].kind).toBe("port-pipes");
  expect(portBeds("quay", 1)[1].kind).toBe("port-draft");
});

it("hears a visible action once, never a snapshot, another visit or a distant body", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play });
  const work = { kind: "pick" as const, key: "first", x: 0, y: 0, heightM: 1 };
  const mate = {
    id: "other",
    connected: true,
    localX: 28,
    localY: 0,
    dead: false,
  } as NonNullable<SceneState["crewmates"]>[number];
  const step = (s: SceneState) => tick(s, { cruise: false });
  step({ ...deck, work, crewmates: [mate] });
  step({ ...deck, work, crewmates: [{ ...mate, dead: true }] });
  const next = { ...deck, work: { ...work, key: "second" } };
  step(next);
  step(next);
  step({ ...next, dead: true });
  step({ ...next, dead: true });
  step({ ...next, selfCharacterId: "later" });
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "lock-pins",
    "body-fall",
    "death",
  ]);
});

it("uses only installed, active machinery and falls back when a hit has no known bill", () => {
  const slots = [
    "reactor.t3.md",
    "shield-generator.t5.md",
    "armor-plate.heavy.sm",
    "fuel-tank.md",
  ].map((componentDefinitionId, i) => ({
    mountId: String(i),
    componentDefinitionId,
  }));
  const s = {
    ...deck,
    shipSystems: {
      shipId: "ship",
      revision: 1n,
      reactors: new Map([["mount:0", true]]),
      shields: [{ powered: true, chargeHp: 1, capacityHp: 2, rechargePerS: 1 }],
    },
  };
  expect(plantRates(s, slots)).toMatchObject({
    reactorRate: 0.87,
    shieldRate: 1.3,
  });
  expect(plantRates({ ...s, mountShipId: "different" }, slots)).toEqual({
    reactorRate: 1,
    shieldRate: undefined,
  });
  expect(impactCue("mount:2", slots)).toBe("impact-armour");
  expect(impactCue("mount:3", slots)).toBe("impact-composite");
  expect(impactCue("mount:0", slots)).toBe("impact-frame");
  expect(impactCue("lost", slots)).toBe("hull-hit");
  expect(glassCue("screen-open", "riftjack", true)).toBe("port-terminal");
  expect(glassCue("screen-line", "amber", true)).toBe("text-line");
});

const panel: PageScreenPlace = {
  id: "screen",
  page: "cameras",
  about: "",
  at: [0, 1, 1],
  room: "hall",
  deck: 0,
  facingDeg: 0,
  leanDeg: 0,
  widthM: 1,
  heightM: 0.5,
  mount: "wall",
  reachM: 2,
  theme: "riftjack",
};

it("locates a used terminal and ignores one outside reach", () => {
  const play = vi.fn(),
    update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update });
  const screen = panel;
  tick(deck, { cruise: false });
  tick.screen("screen-open", screen, true);
  tick.screen("screen-key", screen, true);
  tick(deck, { cruise: false });
  expect(update.mock.lastCall?.[0].loops).toContainEqual(
    expect.objectContaining({ kind: "text-idle" }),
  );
  tick.screen("screen-open", { ...screen, at: [12, 0, 1] });
  tick.screen("screen-leave", undefined);
  tick(deck, { cruise: false });
  expect(update.mock.lastCall?.[0].loops ?? []).not.toContainEqual(
    expect.objectContaining({ kind: "text-idle" }),
  );
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "port-terminal",
    "text-key",
  ]);
});

it("chimes once per newly received batch, ignoring history, one's own words and reconnects", () => {
  const play = vi.spyOn(gameAudio, "play").mockImplementation(() => {});
  try {
    let mark = () => {};
    const now = BigInt(Date.now()) * 1000n;
    const lines = [{ sentMicros: now - 5000000n, own: false }];
    const c = {
      db: {
        ownChat: {
          iter: () => lines,
          onInsert: (fn: () => void) => {
            mark = fn;
          },
          onDelete: () => {},
          removeOnInsert: () => {},
          removeOnDelete: () => {},
        },
      },
    } as unknown as DbConnection;
    const inbox = chatInbox(),
      read = () => inbox.read(c);
    const leave = inbox.attach(c, () => {});
    read();
    lines.push({ sentMicros: now - 1n, own: true });
    mark();
    read();
    expect(play).not.toHaveBeenCalled();
    lines.push({ sentMicros: now, own: false });
    mark();
    read();
    read();
    leave();
    inbox.attach(c, () => {});
    read();
    expect(play).toHaveBeenCalledExactlyOnceWith("chat-arrival", 0.54);
  } finally {
    play.mockRestore();
  }
});

type Work = NonNullable<Parameters<ReturnType<typeof createWorkSounds>>[1]>;
const frame = (extra: Record<string, unknown>) =>
  ({
    shipId: "ship",
    quests: [],
    pirates: [],
    shapes: [],
    rocks: [],
    impacts: [],
    launchers: [],
    items: [],
    pressure: [],
    holes: 0,
    beams: [],
    veins: [],
    chunks: new Map(),
    holds: new Map(),
    ...extra,
  }) as unknown as Work;

it("hears accepted changes to the player's trade, bypass and clothing only once", () => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const lock = { target: "a", actions: ["Stop"], status: "Start" };
  work(deck, frame({ lock, trade: { id: "t", revision: 1 } }));
  const after = frame({
    lock: { ...lock, status: "Stage 2" },
    trade: { id: "t", revision: 2 },
    items: [
      { id: "h", definitionId: "helmet", equipmentSlot: "helmet" },
      { id: "s", definitionId: "suit", equipmentSlot: "chest" },
    ],
  });
  work(deck, after);
  work(deck, { ...after, items: [...after.items] });
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "trade-change",
    "probe-data",
    "helmet-seat",
    "suit-fasten",
  ]);
});

it.each([
  ["iron-ore", "rock-cut-seam-metal"],
  ["phase-quartz", "rock-cut-seam-crystal"],
  ["water-ice", "rock-cut-ice"],
  ["", "rock-cut-stone"],
])("matches a cut on %s without announcing a lost rock", (materialId, cue) => {
  const play = vi.fn(),
    work = createWorkSounds(play);
  const sample = (remainingUnits: number) =>
    frame({
      beams: [{ rockId: "rock", materialId }],
      veins: [{ rockId: "rock", remainingUnits }],
    });
  expect(work(deck, sample(15)).soon).toContain(cue);
  work(deck, sample(12));
  work(deck, frame({}));
  expect(play.mock.calls.map(([name]) => name)).toEqual([cue, "rock-laser"]);
});

it("uses only a confirmed loss at the camera panel in use", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play });
  const screen: PageScreenPlace = { ...panel, theme: "market" };
  const step = (state: "live" | "no-access" | "no-signal") =>
    tick(
      {
        ...deck,
        stationScreens: {
          feeds: [
            { screenId: "screen", slot: 0, cameraId: "one", state, drones: [] },
          ],
        },
      },
      { cruise: false },
    );
  step("live");
  tick.screen("screen-open", screen);
  step("live");
  step("no-access");
  step("no-signal");
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["terminal-seek"]);
  step("live");
  step("no-signal");
  step("no-signal");
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "terminal-seek",
    "screen-no-signal",
  ]);
});

it("routes only the occupied port hall, a nearby gesture and the drone that turns there", () => {
  const play = vi.fn(),
    sounds = createStationSounds(play, () => 0);
  const station = stationStructure(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const hall = station.rooms.get("hall")!,
    piece = hall.floors[0]!;
  const x = piece.reduce((sum, at) => sum + at[0], 0) / piece.length;
  const y = piece.reduce((sum, at) => sum + at[1], 0) / piece.length;
  const at = { deck: hall.deck, x, y };
  sounds.moment({
    station,
    ...at,
    linkId: "",
    now: 1000000n,
    live: { openRows: [], door: () => undefined, lift: () => undefined },
    gestures: [
      { id: "near", x, y },
      { id: "far", x: x + 30, y },
    ],
  } as unknown as StationMoment);
  const read = (intent: string, level: number) =>
    sounds.update({
      stationWays: {},
      localX: x,
      localY: y,
      drones: [{ id: "a", droneType: "trooper", intent, level, ...at }],
    } as unknown as SceneState);
  const first = read("calm", 1);
  expect(first.loops?.map((loop) => loop.kind)).toEqual(
    expect.arrayContaining(["port-mains", "port-races", "drone-hover"]),
  );
  expect(
    read("lock", 50).loops?.find((loop) => loop.kind === "drone-hover")?.rate,
  ).toBeCloseTo(0.78);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["sleeve", "drone-slew"]);
  // Rail glass of a gallery is heard in the hall that it falls into, all else on its own deck.
  const low = station.decks.get(hall.deck)!.elevationM,
    high = [...station.decks.values()].find((d) => d.elevationM > low)!;
  expect(sounds.glassDeck(high.elevationM, high.elevationM - low)).toBe(
    hall.deck,
  );
  expect(sounds.glassDeck(high.elevationM)).toBe(high.deck);
  expect(sounds.update(deck).loops).toBeUndefined();
});

it("cracks, bursts and crunches where the server says that glass is broken", () => {
  const play = vi.fn(),
    audio = createGameAudio(),
    pane = {
      ...{ targetId: "w", kind: "window", weaponId: "pistol", x: 2, y: 0 },
      ...{ z: 1.6, nx: 0, ny: 1, nz: 0, hits: 3, expiresMs: 0 },
      atMs: Date.now() - 5000,
    },
    row = { id: "a", shipId: "ship", deckId: "deck", marks: [], panes: [pane] },
    names = () => play.mock.calls.map(([cue]) => cue);
  const walk = (rows: (typeof row)[]) => {
    play.mockClear();
    const tick = createWorldSound({ ...audio, play });
    for (let x = 0; x < 3; x += 0.25)
      tick({ ...deck, localX: x, surfaceDamage: rows }, { cruise: false });
    return tick;
  };
  walk([]);
  expect(names()).toContain("step");
  expect(names()).not.toContain("shards-step");
  walk([row]);
  expect(names()).toContain("shards-step");
  // Swept up again.
  walk([{ ...row, panes: [{ ...pane, atMs: 1 }] }]);
  expect(names()).not.toContain("shards-step");
  // Only cracked: nothing lies there.
  const tick = walk([{ ...row, panes: [{ ...pane, hits: 2 }] }]);
  expect(names()).not.toContain("shards-step");
  play.mockClear();
  const moment = { id: "w", deckId: "deck", x: 2, y: 0, elevationM: 0 };
  tick.paneMoment({ ...moment, sound: "pane-crack", atMs: 1 });
  tick.paneMoment({ ...moment, sound: "pane-burst-laminated", atMs: 2 });
  tick.paneMoment({ ...moment, sound: "screen-broken", atMs: 3 });
  expect(names()).toEqual([
    "pane-crack",
    "pane-burst-laminated",
    "screen-broken",
  ]);
});
