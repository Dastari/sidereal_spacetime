import { npcProfile } from "@sidereal/content/npcs";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { canStartTalk, npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import { beforeEach, expect, it, vi } from "vitest";
import { questLead, shownFrom } from "./quest-lead";
import {
  createQuests,
  offerView,
  roomOf,
  targetOf,
  type QuestHost,
} from "./quests";

const station = { stationId: "s", planId: "keystone", planRevision: 3 };
const at = npcPlaces(hostedStation(station)!).get("keystone.general")!;
const here = { station, deck: at.deck, x: at.faces[0], y: at.faces[1] };

it("points at the Breaker Shop keeper even from beside the desk screen", () => {
  const port = {
      stationId: "nelcynda",
      planId: NELCYNDA_PLAN.id,
      planRevision: NELCYNDA_PLAN.revision,
    },
    host = hostedStation(port)!,
    npc = npcPlaces(host).get("nelcynda.freight")!,
    target = targetOf("person:" + npc.id),
    lead = (x: number, y: number) =>
      questLead({
        target,
        stations: [],
        spot: { station: port, deck: npc.deck, x, y },
      }).deck!;
  const beside = { deck: npc.deck, x: 26.4, y: 5.71 };
  const room = host.roomAt(npc.deck, beside.x, beside.y)?.id;
  expect(canStartTalk(npc, { ...beside, room })).toBe(true);
  for (const mark of [
    lead(beside.x, beside.y),
    lead(...npc.desks[0]!),
    lead(24.7, 4.27),
    lead(18.46, 5.71),
  ])
    expect(mark).toMatchObject({ label: "Talk", x: npc.x, y: npc.y });
});

it("keeps the star on the clerk from inside the exchange and across the open counter in Market Row", () => {
  const npc = npcPlaces(hostedStation(station)!).get("keystone.freight")!;
  for (const y of [npc.y + 1, npc.y - 3]) {
    const spot = { station, deck: npc.deck, x: npc.x, y };
    const lead = questLead({
      spot,
      target: targetOf("person:" + npc.id),
      stations: [],
    });
    expect(lead.deck).toEqual({
      x: npc.x,
      y: npc.y,
      deck: npc.deck,
      label: "Talk",
    });
  }
});

const reward = {
  credits: 200,
  chitsOf: "federation",
  chits: 15,
  experience: 60,
  items: [
    { item: "medkit", count: 2 },
    { item: "gone", count: 1 },
  ],
};
const row = (questId: string, more = {}) => ({
  questId,
  name: `Quest ${questId}`,
  summary: "Help {person:keystone.general} with {item:medkit}.",
  giver: "keystone.general",
  level: 1,
  reward,
  state: "active",
  steps: [{ text: "Walk", done: false, have: 0, of: 0 }],
  leadsTo: "place:keystone.atrium",
  music: "",
  endsMicros: 0n,
  ...more,
});
let rows: ReturnType<typeof row>[],
  work: {
    npcId: string;
    name: string;
    ready: boolean;
    order?: boolean;
  }[] = [],
  past: object[] = [],
  kept: Record<string, string>,
  spot: typeof here | undefined;
const abandonQuest = vi.fn(async () => {}),
  setMusic = vi.fn(),
  host = {
    connection: () =>
      ({
        isActive: true,
        reducers: { abandonQuest },
        db: {
          ownQuests: { iter: () => rows },
          ownStationWork: { iter: () => work },
          ownQuestPast: { iter: () => past },
          visibleStations: {
            iter: () => [{ planId: "keystone", name: "Keystone" }],
          },
        },
      }) as never,
    spot: () => spot,
    guide: vi.fn((_room: string) => true),
    setMusic,
    failed: vi.fn(),
    changed: vi.fn(),
  } satisfies QuestHost;
/** The actions that the log hands to its window. */
let log: any;
vi.mock("@sidereal/canvas-ui/talk", async (original) => ({
  ...(await original<object>()),
  createQuestLog: (read: unknown, actions: object) =>
    (log = { read, ...actions }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  rows = [row("a"), row("b", { state: "ready", leadsTo: "" })];
  kept = {};
  spot = here;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept[k] ?? null,
    setItem: (k: string, v: string) => (kept[k] = v),
  });
});

it("shows what can be handed in first, and the same list until something changes", () => {
  const quests = createQuests(host),
    list = quests.read();
  expect(list.map((q) => [q.id, q.ready, q.tracked, q.way])).toEqual([
    ["b", true, true, false],
    ["a", false, true, true],
  ]);
  expect(quests.read()).toBe(list);
  // At the edge of the screen the one that the marker belongs to comes first.
  expect(quests.followed().map((q) => q.id)).toEqual(["a", "b"]);
  rows = [rows[0]!];
  expect(quests.read()).toHaveLength(1);
});
it.each(["first-job", "port-message"])(
  "keeps %s followed without controls, map or marker until its target returns",
  (id) => {
    rows = [row(id, { leadsTo: "" })];
    const quests = createQuests(host);
    expect(quests.followed()[0]).toMatchObject({
      lesson: false,
      map: false,
      way: false,
    });
    expect(quests.target()).toBeUndefined();
    rows = [row(id, { leadsTo: "helm" })];
    expect(quests.followed()[0]?.lesson).toBe(true);
    expect(quests.target()).toEqual({ kind: "helm" });
  },
);
it("gives a quest up one time", async () => {
  createQuests(host).open(() => {});
  log.abandon("a");
  log.abandon("b");
  expect(log.read().pending).toBe(true);
  await new Promise((done) => setTimeout(done));
  expect(abandonQuest.mock.calls).toEqual([[{ questId: "a" }]]);
  expect(log.read().pending).toBe(false);
});
it("finds the room of a place and of a person, on this station only", () => {
  expect(roomOf("place:keystone.atrium", here)).toBe("atrium");
  expect(roomOf("person:keystone.general", here)).toBeTruthy();
  expect(roomOf("place:other.atrium", here)).toBeUndefined();
  expect(roomOf("place:keystone.nowhere", here)).toBeUndefined();
  expect(roomOf("place:keystone.atrium", undefined)).toBeUndefined();
  expect(roomOf("", here)).toBeUndefined();
});
it("projects tracked station map pins and fires the quest music call point only on change", () => {
  rows = [
    row("a", { leadsTo: "place:keystone.atrium", music: "27-story-v01" }),
    row("b", { leadsTo: "place:keystone.atrium", state: "ready", music: "" }),
  ];
  const quests = createQuests(host);
  quests.read();
  quests.read();
  expect(setMusic.mock.calls).toEqual([["27-story-v01"]]);
  expect(quests.pins()).toEqual([
    { room: "atrium", name: "Quest b", ready: true },
  ]);
  rows = [];
  quests.read();
  expect(setMusic.mock.calls).toEqual([["27-story-v01"], [undefined]]);
  expect(quests.pins()).toEqual([]);
});
it("lists each person with work once, marks them, and lights the way to them", () => {
  work = [
    { npcId: "keystone.general", name: "Find your feet", ready: false },
    { npcId: "keystone.freight", name: "One signature short", ready: false },
    { npcId: "keystone.freight", name: "Short weight", ready: true },
  ];
  const quests = createQuests(host);
  expect([...quests.marks()]).toEqual([
    ["keystone.general", false],
    ["keystone.freight", true],
  ]);
  quests.open(() => {});
  const views = log.read().work;
  expect(views).toHaveLength(2);
  expect(views).toContainEqual(
    expect.objectContaining({
      id: "work:keystone.freight",
      place: "Freight exchange",
      way: true,
    }),
  );
  // As the marks: whoever waits for a report comes before whoever only has work.
  expect(quests.pins()).toEqual(
    expect.arrayContaining([
      { room: "exchange", name: "Short weight", ready: true },
      expect.objectContaining({
        name: npcProfile("keystone.general")!.name,
        work: true,
      }),
    ]),
  );
  log.visit("work:keystone.freight");
  expect(host.guide).toHaveBeenCalledWith("exchange");
  work = [];
  expect(quests.marks().size).toBe(0);
});
it("leads somebody new without a quest to the nearest person with work, and on when they walk on", () => {
  let now = 0,
    level = 1;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  work = [
    { npcId: "keystone.arrivals-baggage", name: "Far", ready: false },
    { npcId: "keystone.freight", name: "Near", ready: false },
  ];
  rows = [];
  const quests = createQuests({
      ...host,
      who: () => "me",
      newcomer: () => level < 3,
    }),
    next = () => quests.followed().map((q) => [q.id, q.steps[0]!.text]);
  expect(next()).toEqual([
    ["work:keystone.freight", "Talk to EVA MAI at Freight exchange"],
  ]);
  expect(quests.target()).toMatchObject({ person: "keystone.freight" });
  expect(host.guide).toHaveBeenLastCalledWith("exchange");
  // Said no and walked away: the next one.
  const freight = npcPlaces(hostedStation(station)!).get("keystone.freight")!;
  spot = { ...here, deck: freight.deck, x: freight.x, y: freight.y };
  expect(next()[0]![0]).toBe("work:keystone.freight");
  spot = here;
  expect(next()[0]![0]).toBe("work:keystone.arrivals-baggage");
  // Show the way can return to a previous contact, including a haul.
  work[1]!.order = true;
  quests.open(() => {});
  log.visit("work:keystone.freight");
  expect(next()[0]![0]).toBe("work:keystone.freight");
  expect(quests.target()).toMatchObject({ person: "keystone.freight" });
  expect(host.guide).toHaveBeenLastCalledWith("exchange");
  spot = { ...here, deck: freight.deck, x: freight.x, y: freight.y };
  expect(next()[0]![0]).toBe("work:keystone.freight");
  spot = here;
  expect(next()[0]![0]).toBe("work:keystone.arrivals-baggage");
  // Goods for a shop are on the map, and no first errand.
  const people = work;
  work = [
    { npcId: "keystone.general", name: "Ore", ready: false, order: true },
  ];
  expect(next()).toEqual([]);
  expect(quests.pins()).toMatchObject([{ work: true }]);
  work = people;
  // With a quest, or no longer new: nothing but the quests.
  rows = [row("a")];
  expect(next().map(([id]) => id)).toEqual(["a"]);
  rows = [];
  level = 3;
  expect(next()).toEqual([]);
  expect(quests.target()).toBeUndefined();
  work = [];
});
it("has one idea for somebody new in space, and none with a quest or on a station", () => {
  let level = 1,
    idea: { text: string; leadsTo?: string } = { text: "You could cut ore." },
    spot: ReturnType<typeof host.spot> = undefined;
  rows = [];
  const quests = createQuests({
      ...host,
      spot: () => spot,
      who: () => "me",
      newcomer: () => level < 3,
      idea: () => idea,
    }),
    next = () => quests.followed().map((q) => [q.id, q.steps[0]!.text]);
  expect(next()).toEqual([["idea", "You could cut ore."]]);
  expect(quests.target()).toBeUndefined();
  spot = host.spot();
  expect(next()).toEqual([]);
  spot = undefined;
  // Whom it names has the marker, and after the landing the way goes to them, not to the nearest one.
  const person = "keystone.orion-quartermaster";
  idea = { text: "Ask for a patrol.", leadsTo: `person:${person}` };
  next();
  expect(quests.target()).toMatchObject({ person });
  spot = host.spot();
  work = [
    { npcId: "keystone.freight", name: "Near", ready: false },
    { npcId: person, name: "Patrol", ready: false },
  ];
  expect(next()[0]![0]).toBe(`work:${person}`);
  quests.open(() => {});
  log.visit("work:keystone.freight");
  expect(next()[0]![0]).toBe("work:keystone.freight");
  spot = undefined;
  work = [];
  rows = [
    row("haul:box", {
      startedMicros: BigInt(Date.now() - 30000) * 1000n,
      endsMicros: BigInt(Date.now() + 86400000) * 1000n,
    }),
  ];
  expect(next().map(([id]) => id)).toEqual(["haul:box", "idea"]);
  rows = [
    row("haul:box", {
      startedMicros: BigInt(Date.now() - 30000) * 1000n,
      endsMicros: BigInt(Date.now() + 60000) * 1000n,
    }),
  ];
  expect(next().map(([id]) => id)).toEqual(["haul:box"]);
  rows = [row("a")];
  expect(next().map(([id]) => id)).toEqual(["a"]);
  rows = [];
  level = 3;
  expect(next()).toEqual([]);
});
it("lets a quest go first only when its time is short", () => {
  const micros = (s: number) =>
      BigInt(Math.round((Date.now() / 1000 + s) * 1e6)),
    crate = (left: number) =>
      row("crate", {
        startedMicros: micros(-600),
        endsMicros: micros(left),
        leadsTo: "station:tumbe",
      });
  const patrol = row("patrol", {
      startedMicros: micros(-60),
      leadsTo: "station:keystone",
    }),
    leads = () => createQuests({ ...host, who: () => "me" }).target() as object;
  rows = [crate(23 * 3600), patrol];
  expect(leads()).toMatchObject({ planId: "keystone" });
  rows = [crate(600), patrol];
  expect(leads()).toMatchObject({ planId: "tumbe" });
  rows = [];
});
it("counts the time left of a quest that was taken before the page was loaded", () => {
  const micros = (secondsAgo: number) =>
    BigInt(Math.round((Date.now() / 1000 - secondsAgo) * 1e6));
  rows = [
    row("a", { startedMicros: micros(400), endsMicros: micros(400 - 600) }),
  ];
  expect(createQuests(host).read()[0]!.leftS).toBeCloseTo(200, 0);
  rows = [];
});
it("says a step that is done one time, with what comes next, and never what it finds at the start", () => {
  const two = (done: boolean) => [
    { text: "Sit down", done, have: 0, of: 0 },
    ...(done ? [{ text: "Fly", done: false, have: 0, of: 0 }] : []),
  ];
  rows = [row("a", { steps: two(false) }), row("gone"), row("given")];
  const quests = createQuests({ ...host, who: () => "me" });
  quests.read();
  expect(quests.notice()).toBeUndefined();
  rows = [row("a", { steps: two(true) }), rows[1]!, rows[2]!];
  quests.read();
  expect(quests.notice()).toMatchObject({
    title: "Step done",
    detail: "Next: Fly",
  });
  // Hidden for now, as when a station closes: nobody is told that it is done.
  const told = quests.notice(),
    [first, gone, given] = rows;
  rows = [first!, given!];
  quests.read();
  expect(quests.notice()).toBe(told);
  rows = [first!, gone!, given!];
  quests.read();
  rows = [first!, { ...gone!, state: "done" }, given!];
  expect(quests.read().map(({ id }) => id)).toEqual(["a", "given"]);
  expect(quests.notice()).toMatchObject({
    title: "Quest done",
    detail: "Quest gone",
  });
  expect(quests.notice()?.failed).toBeFalsy();
  // One that went wrong never wears the sign of a success (#2528).
  rows = [first!, { ...gone!, state: "active" }, given!];
  quests.read();
  rows = [first!, { ...gone!, state: "failed" }, given!];
  quests.read();
  expect(quests.notice()).toMatchObject({
    ...{ title: "Quest failed", detail: "Quest gone", failed: true },
  });
  quests.open(() => {});
  log.abandon("given");
  const last = quests.notice();
  rows = [first!];
  quests.read();
  expect(quests.notice()).toBe(last);
});
it("says what was paid for a quest that is handed in, and nothing for one that is given up", () => {
  rows = [row("a", { state: "ready" }), row("b", { state: "ready" })];
  const quests = createQuests({ ...host, who: () => "me" });
  quests.open(() => {});
  quests.read();
  log.abandon("b");
  rows = [rows[0]!];
  quests.read();
  expect(quests.notice()).toBeUndefined();
  rows = [];
  quests.read();
  expect(quests.notice()).toMatchObject({
    title: "You got 200 cr, 15 Chits",
    detail: "2 × FIELD MEDKIT",
  });
});
it("leads to the quest whose time runs out, then to the newest, and after the pay to somebody else", () => {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
  const micros = (seconds: number) =>
      BigInt(Math.round((Date.now() / 1000 + seconds) * 1e6)),
    old = row("a", { startedMicros: micros(-900), endsMicros: 0n }),
    young = row("b", {
      startedMicros: micros(-60),
      endsMicros: 0n,
      leadsTo: "person:keystone.freight",
    });
  rows = [old, young];
  const quests = createQuests({
    ...host,
    who: () => "me",
    newcomer: () => true,
  });
  expect(quests.target()).toMatchObject({ person: "keystone.freight" });
  rows = [{ ...old, endsMicros: micros(300) }, young];
  expect(quests.target()).toMatchObject({ room: "atrium" });
  work = [
    { npcId: "keystone.general", name: "Near", ready: false },
    { npcId: "keystone.freight", name: "Far", ready: false },
  ];
  rows = [row("a", { state: "ready" })];
  quests.followed();
  rows = [];
  expect(quests.followed()[0]!.id).toBe("work:keystone.freight");
  work = [work[0]!];
  expect(quests.followed()[0]!.id).toBe("work:keystone.general");
  work = [];
});
it("lights the way to each new room of the followed quest one time", () => {
  rows = [row("a")];
  const quests = createQuests(host);
  // On the gangway there is no way yet: asked again until there is one.
  host.guide.mockReturnValueOnce(false);
  quests.read();
  quests.read();
  quests.read();
  expect(host.guide.mock.calls).toEqual([["atrium"], ["atrium"]]);
  rows = [row("a", { leadsTo: "person:keystone.general" })];
  quests.read();
  expect(host.guide).toHaveBeenCalledTimes(3);
});
it("leaves the destination of the player on the map until they are there", () => {
  let own = false;
  rows = [row("a")];
  const quests = createQuests({ ...host, ownWay: () => own });
  quests.read();
  own = true;
  rows = [row("a", { leadsTo: "person:keystone.general" })];
  quests.read();
  expect(host.guide.mock.calls).toEqual([["atrium"]]);
  own = false;
  quests.read();
  expect(host.guide).toHaveBeenCalledTimes(2);
});
it("points from every place to where the followed quest goes on", () => {
  const target = targetOf("person:keystone.general"),
    stations = [
      {
        stationId: "far",
        planId: "keystone",
        planRevision: 0,
        name: "Keystone",
        x: 5,
        y: 6,
        heading: 0,
      },
    ],
    helm = { x: 1, y: 2 },
    exit = { planId: "keystone", x: 3, y: 0 };
  // Aboard and free: to the helm. Docked there: out of the door. In flight: to the station.
  expect(questLead({ target, stations, aboard: { helm } }).deck).toMatchObject(
    helm,
  );
  expect(
    questLead({ target, stations, aboard: { helm, exit } }).deck,
  ).toMatchObject({ x: 3, y: 0 });
  // To the middle of the station.
  expect(questLead({ target, stations }).space).toMatchObject({
    x: 106.5,
    y: 41,
  });
  // The gun platform tells where it is, but only in its own system.
  const platform = targetOf("gun-platform");
  expect(
    questLead({ target: platform, stations, platform: { x: 9, y: 8 } }).space,
  ).toMatchObject({ x: 9, y: 8 });
  expect(questLead({ target: platform, stations })).toEqual({});
  // For ore: to the ship, and out there to the field near who wants it, wherever the ship is.
  const ore = targetOf("field:keystone.cargo-loader"),
    fields = [
      { name: "Far", at: [400, 0] as [number, number] },
      { name: "Near", at: [110, 0] as [number, number] },
    ],
    ship = { x: 390, y: 0 };
  expect(
    questLead({ target: ore, stations, aboard: { helm } }).deck,
  ).toBeDefined();
  expect(questLead({ target: ore, stations, fields, ship }).space).toEqual({
    x: 110,
    y: 0,
    lines: ["NEAR"],
  });
  // To a station that is not in this system: through its only gate. From the deck of another: to the
  // own ship.
  const beyond = targetOf("person:tumbe.freight"),
    gate = { name: "Wild Gate", systemId: "here", x: 7, y: 8 },
    systemId = "here",
    gates = [gate, { ...gate, systemId: "there", x: 1 }];
  expect(
    questLead({ target: beyond, stations, systemId, gates }).space,
  ).toEqual({
    ...{ x: 7, y: 8, lines: ["WILD GATE"] },
  });
  expect(
    questLead({
      ...{ target: beyond, stations, systemId },
      gates: [...gates, { ...gate, x: 9 }],
    }),
  ).toEqual({});
  expect(
    questLead({
      ...{ target: beyond, stations, spot: here },
      ownShip: { deck: 2, x: at.x + 1, y: at.y },
    }).deck,
  ).toMatchObject({ label: "Your ship" });
  // On the station: to the person, and to a room only from outside of it.
  expect(questLead({ target, stations, spot: here }).deck).toMatchObject({
    x: at.x,
    y: at.y,
  });
  const room = targetOf(
    `place:keystone.${roomOf("person:keystone.general", here)}`,
  );
  expect(questLead({ target: room, stations, spot: here })).toEqual({});
  expect(questLead({ target: undefined, stations })).toEqual({});
  // To the helm from the deck of a station: to the hatch of the own ship, if it is docked there.
  // On the gangway already, in no room yet.
  const gangway = { station, deck: 2, x: 98.4, y: 139.3 };
  expect(
    questLead({ target, stations, spot: gangway }).deck!.distance,
  ).toBeGreaterThan(20);
  // In the lift that hangs over the hall: out by its door, not through its glass.
  const lift = { station, deck: 3, x: 149, y: 91 },
    out = questLead({ target, stations, spot: lift }).deck!;
  expect(out).toMatchObject({ label: "Deck 2", deck: 3, waypoint: true });
  const helmward = { target: targetOf("helm"), stations, spot: here },
    ownShip = { deck: 2, x: at.x + 1, y: at.y };
  expect(questLead(helmward)).toEqual({});
  expect(questLead({ ...helmward, ownShip }).deck).toMatchObject({
    ...ownShip,
    label: "Your ship",
  });
  // From a room far away: to the next door on the way, with the length of the whole way.
  const arrived = { station, deck: 2, x: 100, y: 136 },
    door = questLead({ target, stations, spot: arrived }).deck!;
  expect(door.label).toMatch(/to the general store/i);
  expect(door.waypoint).toBe(true);
  expect(door.distance).toBeGreaterThan(Math.hypot(at.x - 100, at.y - 136));
  expect(Math.hypot(door.x - 100, door.y - 136)).toBeLessThan(
    door.distance! / 2,
  );
});
it("points off the screen towards what lies behind the camera", () => {
  const project = (x: number, y: number) =>
    y < -20 ? undefined : { x: 400 + x * 10, y: 300 - y * 10 };
  expect(shownFrom(project, { x: 0, y: 0 }, { x: 3, y: 4 })).toEqual({
    x: 430,
    y: 260,
  });
  const behind = shownFrom(project, { x: 0, y: 0 }, { x: -30, y: -60 })!;
  expect(behind.x).toBeLessThan(0);
  expect(behind.y).toBeGreaterThan(600);
});

it("keeps what is followed for each character, and leads to the chosen quest", () => {
  rows = [
    row("a"),
    row("b", { leadsTo: "station:keystone", startedMicros: 5n }),
  ];
  let who = "one";
  const quests = createQuests({ ...host, who: () => who }),
    leading = () => quests.followed().find((q) => q.leads)?.id;
  quests.read();
  expect(leading()).toBe("b");
  expect(quests.followed(174).map((q) => q.routeLength)).toEqual([
    "170 m",
    undefined,
  ]);
  expect(quests.followed(1674)[0]!.routeLength).toBe("1.7 km");
  expect(quests.followed()[0]!.routeLength).toBeUndefined();
  quests.tracker.choose("a");
  expect(leading()).toBe("a");
  // No longer followed: the marker goes on to the next one.
  quests.tracker.follow("a");
  expect(leading()).toBe("b");
  expect(quests.read().find((q) => q.id === "a")!.tracked).toBe(false);
  who = "two";
  const other = createQuests({ ...host, who: () => who });
  expect(other.read().every((q) => q.tracked)).toBe(true);
  who = "one";
  const again = createQuests({ ...host, who: () => who });
  again.read();
  expect(again.read().map((q) => q.tracked)).toEqual([false, true]);
});
it("shows a place in space on the chart, and the helm nowhere", () => {
  rows = [
    row("far", { leadsTo: "station:elsewhere" }),
    row("ship", { leadsTo: "helm" }),
    row("near"),
  ];
  const chart = vi.fn(() => true),
    quests = createQuests({ ...host, chart });
  expect(quests.read().map((q) => [q.id, q.map, q.way])).toEqual([
    ["far", true, true],
    ["ship", false, false],
    ["near", false, true],
  ]);
  quests.open(() => {});
  log.show("far");
  expect(chart).toHaveBeenCalledWith({ kind: "station", planId: "elsewhere" });
  expect(host.guide).not.toHaveBeenCalled();
});

it("lists what is over, the latest first, and says when it can be taken again", () => {
  const now = Math.floor(Date.now() / 1000),
    ended = (questId: string, hoursAgo: number, more: object) => ({
      ...row(questId),
      ...{ state: "done", times: 1, againMicros: 0n },
      endedMicros: BigInt(now - hoursAgo * 3600) * 1_000_000n,
      ...more,
    });
  past = [
    ended("old", 50, {}),
    ended("new", 3, { againMicros: BigInt(now + 7200) * 1_000_000n }),
    ended("lost", 5, { state: "failed", times: 0, againMicros: 1n }),
  ];
  createQuests(host).open(() => {});
  expect(
    log.read().past.map((q: any) => [q.id, q.state, q.when, q.again]),
  ).toEqual([
    ["new", "done", "3 h ago", "Can be taken again in 2 h"],
    ["lost", "failed", "5 h ago", "Can be taken again"],
    ["old", "done", "2 days ago", undefined],
  ]);
  past = [];
});

it("names the same person on the offer, tracker and next step notice", () => {
  const first = { text: "Dock", done: false, have: 0, of: 0 };
  const second = { ...first, text: "Ask {person:keystone.general} for work" };
  const expected = `Ask ${npcProfile("keystone.general")!.name.toUpperCase()} for work`;
  const quests = createQuests({ ...host, who: () => "me" });
  rows = [row("first-job", { steps: [first] })];
  quests.read();
  rows = [row("first-job", { steps: [{ ...first, done: true }, second] })];
  expect(quests.followed()[0]!.steps[1]!.text).toBe(expected);
  expect(quests.notice()?.detail).toBe(`Next: ${expected}`);
  expect(
    offerView({ ...rows[0]!, steps: [second.text], repeatMinutes: 0 }, host)
      .steps,
  ).toEqual([expected]);
});

it.each(["find", "follow the line to"])(
  "updates the first job on leaving and reboarding without a new quest row (%s)",
  (verb) => {
    const step = {
      text: `Leave your ship and ${verb} {person:keystone.general}`,
      done: false,
      have: 0,
      of: 0,
    };
    rows = [
      row("first-job", { leadsTo: "place:keystone.general", steps: [step] }),
    ];
    spot = undefined;
    const quests = createQuests(host);
    const aboard = quests.read()[0]!.steps[0]!.text;
    expect(aboard).toMatch(/^Leave your ship and find /);
    spot = { ...here, deck: -1, x: 47, y: 16 };
    const next = `Find ${npcProfile("keystone.general")!.name.toUpperCase()}`;
    expect(quests.followed()[0]!.steps[0]!.text).toBe(next);
    expect(quests.read()[0]!.steps[0]!.text).toBe(next);
    expect(quests.notice()).toBeUndefined();
    spot = undefined;
    expect(quests.followed()[0]!.steps[0]!.text).toBe(aboard);
    spot = here;
    rows = [
      row("first-job", {
        leadsTo: "place:keystone.general",
        steps: [{ ...step, text: "Visit the shop" }],
      }),
    ];
    expect(quests.read()[0]!.steps[0]!.text).toBe("Visit the shop");
  },
);
