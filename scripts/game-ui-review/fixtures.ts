/** Invented readings for reviewing the game interface without a connection.
 * Every field exists in the state the client builds; nothing here is authority. */
import { targets } from "./targets";
import type {
  GameUIActions,
  GameUIState,
  ObjectTipState,
} from "../../packages/canvas-ui/src/index";
import { GRAPHICS_DEFAULTS } from "../../packages/render/src/graphics-settings-data";
import {
  QUALITY,
  type RenderQuality,
} from "../../packages/render/src/quality-presets";
import type { FireOverlay } from "../../packages/canvas-ui/src/fire-control";
import {
  createServiceWindow,
  type ServiceRow,
} from "../../packages/canvas-ui/src/service-window";
import type { CanvasServiceView } from "../../packages/canvas-ui/src/ship-systems";
import { flightReading, networkReading, readingActions } from "./readings";

const items = [
  ["carbine", "hand_r"],
  ["compact-pistol", ""],
  ["scanner", ""],
  ["plasma-cutter", ""],
  ["medkit", ""],
  ["power-cell", ""],
  ["field-pack", "back"],
].map(([definitionId, equipmentSlot], i) => ({
  id: "item-" + definitionId,
  definitionId,
  quantity: definitionId === "power-cell" ? 6 : 1,
  containerId: equipmentSlot ? "" : "pack",
  equipmentSlot: equipmentSlot as never,
  x: i,
  y: 0,
  rotated: false,
}));
export const inventory: NonNullable<GameUIState["inventory"]> = {
  revision: "1",
  items,
  containers: [
    {
      id: "pack",
      parentItemId: "item-field-pack",
      kind: "grid",
      name: "Field pack",
      width: 10,
      height: 6,
      maxMassKg: 40,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      carried: true,
    },
  ],
  hotbar: [
    { slot: 0, itemId: "item-carbine" },
    { slot: 1, itemId: "item-compact-pistol" },
    { slot: 2, itemId: "item-scanner" },
    { slot: 3, itemId: "item-plasma-cutter" },
  ],
  carriedMassKg: 21.4,
  carryLimitKg: 45,
};
const reserves = {
  oxygenLitres: { current: 412.6, max: 600 },
  batteryKJ: { current: 288, max: 900 },
  propellantKg: { current: 1.4, max: 8 },
};
const faction = (
  id: string,
  name: string,
  theirs: number,
  yours: number,
  war: { yourWar?: boolean; theirWar?: boolean } = {},
) => ({ id, name, theirs, yours, yourWar: false, theirWar: false, ...war });
const foot: GameUIState = {
  status: "ready",
  error: "",
  modelStatus: "Models ready",
  hasActor: true,
  connected: true,
  actorName: "Rhea Calder",
  shipName: "Wayfarer",
  seated: false,
  interior: true,
  speed: 0,
  heading: 42,
  mass: 186400,
  x: 1284.6,
  y: -402.1,
  pending: false,
  reducedMotion: false,
  reducedFlash: false,
  effectAmount: 1,
  nightVision: true,
  destinations: [
    ["Aster Station", "station", 5200, 3100],
    ["Kepler Reach", "planet", 48200, -21000],
    ["Meridian", "moon", 61000, -18400],
    ["Halden Yard", "station", -9200, 4100],
  ].map(([name, kind, x, y], i) => ({
    id: "body-" + i,
    name: name as string,
    kind: kind as string,
    x: x as number,
    y: y as number,
  })),
  tactical: {
    scope: "review",
    characterId: "rhea",
    systemId: "aster",
    canPilot: true,
    active: false,
    waypoint: { x: 5200, y: 3100 },
  } as GameUIState["tactical"],
  progress: {
    characterId: "rhea",
    experience: 5200,
    skills: {},
    owned: ["brace"],
    dayBonusLeft: 640,
  },
  account: {
    name: "rhea.calder",
    note: "Characters and ships are saved on the server.",
    transfer: true,
  },
  accountKind: "oidc",
  vesselServices: [
    ["ship-systems", "Ship systems"],
    ["component-control", "Machines and lines"],
    ["cargo", "Cargo manager"],
    ["atmosphere", "Atmosphere"],
    ["eva-links", "Docking & rescue"],
    ["eva-suit", "EVA suit"],
    ["quests", "Quests"],
    ["wallet", "Wallet"],
  ].map(([id, label]) => ({ id, label })),
  audioUsual: {
    ...{ master: 0.75, music: 0.85, ambience: 0.6, effects: 0.95, ui: 0.8 },
    ...{ muted: false, ringing: true },
  },
  audio: {
    master: 0.8,
    music: 0.45,
    ambience: 0.7,
    effects: 0.9,
    ui: 0.6,
    muted: false,
  },
  graphics: { ...GRAPHICS_DEFAULTS },
  localLightLimit: "all",
  antialiasing: {
    requested: { mode: "msaa-fxaa", samples: 4 },
    effective: { mode: "msaa-fxaa", samples: 4, renderScale: 1, fxaa: true },
    pending: false,
  },
  combat: {
    enabled: false,
    active: false,
    weaponName: "Carbine",
    definitionId: "carbine",
    energy: 22,
    capacity: 30,
    shotCost: 1,
    spares: 3,
  },
  vitals: {
    health: 86,
    maxHealth: 120,
    state: "alive",
    downedUntilMicros: 0n,
    hitSequence: 3n,
    lastHitDamage: 14,
  },
  suit: {
    reserves,
    helmetSealed: false,
    sealIntegrity: 1,
    maglockActive: false,
    maglockRequested: false,
  },
  factions: {
    rows: [
      faction("federation", "Federation", 36, 12),
      faction("helios", "Helios League", -20, 0),
      faction("drift", "Drift Clans", -82, -40),
    ],
  },
  inventory,
};
const ship: NonNullable<GameUIState["shipHud"]> = {
  flight: "Core powered",
  cruiseAvailable: true,
  cruiseActive: false,
  integrity: { hp: 8420, maxHp: 10000, damaged: 2, count: 48 },
  shields: Array.from({ length: 8 }, (_, sector) => ({
    sector,
    chargeHp: sector === 2 ? 410 : 760,
    capacityHp: 800,
    powered: true,
  })),
  grid: { generationW: 940_000, demandW: 612_000, brownout: false },
  propellant: { remainingL: 1840, capacityL: 2600 },
  weapons: {
    selected: "guns",
    guns: { count: 6 },
    missiles: { count: 2 },
  },
  ping: { reason: "", readyMicros: 0n },
  lamps: { front: true, spot: false },
  defense: {
    enabled: false,
    status: "Watching",
    lastDamage: 0,
    shotsLeft: 90,
  },
  rearm: {
    shipId: "wayfarer",
    bank: "guns",
    left: 312,
    spares: 1200,
    price: 1840,
    quote: 1840,
    stationId: "aster",
    stationName: "Aster Station",
    credits: 25_640n,
    canTest: false,
    unlimited: false,
  },
  fire: {
    number: 1,
    groups: [
      { number: 1, guns: 4, missiles: 0 },
      { number: 2, guns: 2, missiles: 0 },
      { number: 3, guns: 0, missiles: 2 },
      { number: 4, guns: 0, missiles: 0 },
      { number: 5, guns: 0, missiles: 0 },
      { number: 6, guns: 0, missiles: 0 },
    ],
    active: { count: 4 },
  },
};
/** What stands beside an object in each picture. */
const tipOf = (state: GameUIState): ObjectTipState | undefined => {
  const only = (name: string, label: string, object?: string) => ({
    name,
    brief: true,
    rows: [
      { id: "use", label, ...(object && { object }), key: "E", allowed: true },
    ],
  });
  if (state.seated) return only("Helm", "Leave the helm");
  const anchor = {
    x: innerWidth * 0.55,
    y: innerHeight * 0.42,
    w: 60,
    h: 60,
  };
  // In a fight outside no door is in reach. It would take the place of the target's strip.
  if (state.eva && state.combat?.enabled) return;
  if (state.eva) return { ...only("Hull button", "Open outer door"), anchor };
  if (state.airlock) return { ...only("Wall button", "Stop"), anchor };
  return { ...only("Cargo locker", "Open", "Cargo locker"), anchor };
};
const helm: GameUIState = {
  ...foot,
  interior: false,
  seated: true,
  speed: 142.6,
  heading: 318,
  shipHud: ship,
  networkTelemetry: networkReading,
  flightTelemetry: { id: "wayfarer", read: () => flightReading() },
};
const missile = {
  variant: "seeker",
  warhead: "he",
  target: "raider",
  ready: true,
  name: "Raider",
} as const;
const missiles: GameUIState = {
  ...helm,
  markerTarget: {
    x: 1600,
    y: 40,
    key: "raider",
    vitals: { hull: 62, shield: 18 },
  },
  shipHud: {
    ...ship,
    afterburner: { active: true, locked: false, heat: 0.72 },
    defense: { ...ship.defense!, enabled: true, status: "Returning fire" },
    fire: { ...ship.fire!, number: 3, active: { count: 2 }, missile },
  },
};
const firing = (patch: object): GameUIState => ({
  ...missiles,
  markerTarget: undefined,
  shipHud: {
    ...missiles.shipHud!,
    fire: { ...missiles.shipHud!.fire!, missile: { ...missile, ...patch } },
  },
});
const offer = {
  admitted: false,
  ready: true,
  canJoin: false,
  pending: false,
  contactCount: 0,
  message: "Return from construction review first.",
  reviewRequired: false,
};
const sentinel = { factionId: "federation", distanceM: 175, x: 175, y: 0 };
const hit = {
  shotSequence: 9n,
  damage: 27,
  kind: "character",
  label: "Raider",
  targetState: "alive",
  targetHp: 43,
  targetMaxHp: 100,
};
/** Named situations. `foot` is the resting state; the rest change what matters. */
const GATE = "space:gate:bise",
  WAY_IN = { x: 178, y: 9 };
const selected = (
  placementId: string,
  name: string,
  category: string,
): NonNullable<GameUIState["objectDetails"]> => ({
  ...{ placementId, name, category, target: true },
  stats: [
    { label: "Leads to", value: "Acubens" },
    { label: "Owner", value: "Riftjack" },
    { label: "Price", value: "Free" },
  ],
  actions: [],
});
export const states: Record<string, GameUIState> = {
  foot,
  combat: { ...foot, combat: { ...foot.combat!, enabled: true, active: true } },
  hit: {
    ...foot,
    combat: { ...foot.combat!, enabled: true, active: true, lastHit: hit },
    vitals: { ...foot.vitals!, hitSequence: 4n, health: 72 },
  },
  airlock: {
    ...foot,
    zones: ["Airlock", "Port corridor"],
    airlock: {
      phase: "Venting",
      pressureKpa: 48.3,
      cycle: {
        endsMicros: BigInt(Date.now() + 42_000) * 1000n,
        cycleMicros: 60_000_000,
      },
    },
  },
  suit: {
    ...foot,
    suitWarning: { reason: "Helmet open", danger: false, due: 0n },
  },
  /** No air in the whole ship: a tow is free. */
  tow: {
    ...foot,
    zones: ["Port corridor"],
    rescue: { suit: true, tow: "offer" },
  },
  eva: {
    ...foot,
    interior: false,
    vitals: { ...foot.vitals!, health: 104 },
    eva: {
      label: "EVA · Drifting 2.4 m/s",
      help: "",
      maglock: false,
      stranded: true,
      beacon: false,
      reserves,
    },
  },
  dead: {
    ...foot,
    vitals: {
      ...foot.vitals!,
      health: 0,
      state: "dead",
      downedUntilMicros: 0n,
      respawnAt: "aboard Wayfarer",
    },
  },
  helm,
  cruise: {
    ...helm,
    speed: 1300.5,
    shipHud: { ...ship, cruiseActive: true, cruiseSpeed: 1300.5 },
  },
  /** The ship flies by itself: the goal, the time left and how much of the way is done. */
  autopilot: {
    ...helm,
    speed: 212.4,
    tactical: { ...helm.tactical!, active: true },
    shipHud: {
      ...ship,
      cruiseActive: true,
      autopilot: "Keystone · 40 s left",
      route: { goal: "Keystone", left: "40 s", progress: 0.72 },
    },
  },
  /** The supercruise field runs up, and holds. */
  charging: {
    ...helm,
    speed: 48_000,
    shipHud: { ...ship, cruiseActive: true, transitSpeed: 48_000 },
  },
  transit: {
    ...helm,
    speed: 200_000,
    shipHud: { ...ship, cruiseActive: true, transitSpeed: 200_000 },
  },
  missiles,
  /** A gate and a station selected, and damage. */
  gate: { ...helm, objectDetails: selected(GATE, "Bise", "Jump gate") },
  station: {
    ...helm,
    objectDetails: selected("space:station:a", "Keystone", "Station"),
  },
  ...Object.fromEntries(
    Object.entries(targets).map(([kind, { details }]) => [
      "target-" + kind,
      { ...helm, objectDetails: details },
    ]),
  ),
  trouble: {
    ...missiles,
    shipTrouble: {
      items: [
        {
          ...{ id: "hull", icon: "warning", title: "Hull open" },
          ...{ detail: "Cabin", danger: true },
        },
        {
          ...{ id: "engine", icon: "warning", title: "Engine out" },
          ...{ detail: "Port side", danger: false },
        },
      ],
    },
  },
  /** Fire control: `aim=...` in the address places the pointer. */
  seeking: firing({ target: undefined, ready: false, name: undefined }),
  acquiring: firing({ warhead: "emp", ready: false }),
  breaker: firing({ variant: "breaker", warhead: "cluster" }),
  unguided: firing({
    variant: "standard",
    target: undefined,
    ready: false,
    name: undefined,
  }),
  war: {
    ...helm,
    factions: {
      sentinel,
      rows: [
        faction("federation", "Federation", 36, 12, { yourWar: true }),
        ...foot.factions!.rows.slice(1),
      ],
    },
  },
  sentinel: { ...helm, factions: { ...foot.factions!, sentinel } },
  /** The chart: a station two kilometres off and a way to it. */
  chart: {
    ...helm,
    factions: {
      ...foot.factions!,
      sentinel: { factionId: "federation", distanceM: 1530, x: 60, y: -1330 },
    },
  },
  offer: { ...foot, sharedEntry: offer },
  "offer-helm": { ...helm, sharedEntry: offer },
  "one-faction": {
    ...helm,
    factions: { rows: foot.factions!.rows.slice(0, 1), sentinel },
  },
  refused: {
    ...foot,
    error: "Your stance was not saved. Reconnect and try again.",
  },
  damaged: {
    ...helm,
    flightTelemetry: { id: "wayfarer", read: () => flightReading(true) },
    shipHud: {
      ...ship,
      integrity: { hp: 2100, maxHp: 10000, damaged: 19, count: 48 },
      grid: { generationW: 410_000, demandW: 612_000, brownout: true },
      propellant: { remainingL: 240, capacityL: 2600 },
      fire: { ...ship.fire!, active: { count: 4, blocked: "No power" } },
    },
  },
  error: { ...foot, error: "That locker is out of reach." },
  offline: { ...foot, status: "offline", connected: false },
  create: { ...foot, hasActor: false },
};
/** At a gate that is selected and the goal of the job: its way in lies low in the picture. */
states["way-in"] = {
  ...states["target-gate"]!,
  objectDetails: {
    ...states["target-gate"]!.objectDetails!,
    position: { x: 296, y: -26 },
  },
  ...{ x: 0, y: 0 },
  objective: { x: 296, y: -26, lines: ["Bise"] },
  tactical: { ...states.helm!.tactical!, waypoint: WAY_IN },
};
/** The same at the other side, where the card, the chat and the ship stand under each other. */
states["way-left"] = {
  ...states["way-in"],
  objectDetails: {
    ...states["way-in"].objectDetails!,
    position: { x: -160, y: -250 },
  },
  objective: { x: -160, y: -250, lines: ["Bise"] },
  tactical: { ...states.helm!.tactical!, waypoint: { x: 9, y: -179 } },
};
/** Outside with a weapon up and a ship selected. */
states["eva-fight"] = {
  ...states.eva!,
  combat: states.combat!.combat,
  objectDetails: targets.ship!.details,
};
const rows: ServiceRow[] = [
  {
    kind: "text",
    text: "Helmet sealed. Suit pressure is normal.",
    tone: "normal",
  },
  {
    kind: "text",
    text: "Oxygen 412.6 / 600 L · Battery 288 / 900 kJ",
    tone: "muted",
  },
  { kind: "button", id: "seal", text: "Open helmet", run() {}, primary: true },
  { kind: "button", id: "boots", text: "Magnetic boots", run() {} },
  { kind: "button", id: "wait", text: "Refilling", run() {}, pending: true },
  {
    kind: "text",
    text: "Suit refill needs a powered locker.",
    tone: "warning",
  },
  {
    kind: "input",
    id: "label",
    label: "Suit label",
    value: "Rhea EVA 2",
    change() {},
  },
  {
    kind: "input",
    id: "amount",
    label: "Cells to load",
    value: "2",
    maxQuantity: 6,
    change() {},
  },
  ...["Crate dolly", "Tool cabinet", "Suit rack"].map(
    (text, i): ServiceRow => ({
      kind: "choice",
      id: "choice-" + i,
      text,
      detail: "Stands against a wall · 120 kg",
      badge: "2 × 1 m",
      disabled: i === 2,
      run() {},
    }),
  ),
  {
    kind: "text",
    text: "The locker is out of reach. Move closer to use it.",
    tone: "error",
  },
  { kind: "button", id: "drop", text: "Vent suit", run() {}, danger: true },
];
const query = new URLSearchParams(globalThis.location?.search);
/** Which situation a service window opens in. */
const scene = query.get("scene") ?? "";
const aim = query.get("aim")?.split(",").map(Number);
/** Two turrets with limited arcs, aimed at a share of the screen. */
function envelope([px, py]: readonly number[]): FireOverlay {
  const wide = innerWidth / innerHeight;
  const cone = (x: number, y: number, from: number, to: number) => {
    const at = (radius: number, turn: number) => ({
      x: x + (radius * Math.cos(turn)) / wide,
      y: y - radius * Math.sin(turn),
    });
    const arc = (radius: number) =>
      Array.from({ length: 25 }, (_, i) =>
        at(radius, from + ((to - from) * i) / 24),
      );
    const turn = Math.atan2(y - py, (px - x) * wide);
    return {
      origin: { x, y },
      range: 2400,
      effective: 1500,
      distance: Math.hypot((px - x) * wide, py - y) * 5000,
      inside: turn >= from && turn <= to,
      edges: [at(0.48, from), at(0.48, to)],
      outer: arc(0.48),
      inner: arc(0.3),
    };
  };
  const main = cone(0.5, 0.52, 0.2, 2.6);
  return {
    ...main,
    part: { name: "Engine", percent: 45, of: "raider" },
    pointer: { x: px, y: py },
    arc: 2.4,
    damage: Math.max(0.35, Math.min(1, 1.6 - main.distance / 2400)),
    others: [cone(0.48, 0.5, 0.9, 3)],
    contacts: [
      { id: "raider", name: "Raider", distance: 1480, x: 0.62, y: 0.34 },
      { id: "corsair", name: "Corsair", distance: 1910, x: 0.42, y: 0.24 },
    ],
  };
}
export function fixtureActions(
  read: () => GameUIState,
  set: (patch: Partial<GameUIState>) => void,
  log: (name: string, value?: unknown) => void,
): GameUIActions {
  let service: CanvasServiceView | undefined,
    quality: RenderQuality = QUALITY.high;
  const changeFaction = (id: string, patch: object) => {
    const { factions } = read();
    if (factions)
      set({
        factions: {
          ...factions,
          rows: factions.rows.map((r) =>
            r.id === id ? { ...r, ...patch } : r,
          ),
        },
      });
  };
  const call =
    (name: string) =>
    (value?: unknown): void =>
      log(name, value);
  /** Beside a gate, a station or nothing: `?berth=assigned` or `drive`, `?near`. */
  const target = () => read().objectDetails?.placementId,
    fixture = () =>
      Object.values(targets).find(
        ({ details }) =>
          details.placementId === read().objectDetails?.placementId,
      );
  /** What the game says of its own: `?step` and `?slow`, and with `review.patch` the rest. */
  const stepUntil = performance.now() + 6000;
  const said = {
    questNotice: () =>
      query.has("step")
        ? {
            title: "Step done",
            detail: "Next: bring two medkits to the quartermaster",
            until: stepUntil,
          }
        : undefined,
    readQuality: () => ({
      ...{ value: quality, pending: false, queued: false, scale: 1 },
      ...{ usual: "high" as const, find: call("find-quality") },
      change(patch: Partial<RenderQuality>) {
        quality = { ...quality, ...patch };
        set({});
      },
    }),
    qualityHint: () => (query.has("slow") ? ("low" as const) : undefined),
    diagnosticsQuality: call("quality"),
  };
  const flying = {
    requestBerth: call("request-berth"),
    cancelBerth: call("cancel-berth"),
    leaveBerth: call("leave-berth"),
    dockByItself: call("dock-by-itself"),
    undockByItself: call("undock-by-itself"),
    moveCargo: call("move-cargo"),
    stopCargo: call("stop-cargo"),
    useGate: call("use-gate"),
  };
  const berths = {
    station: "Keystone",
    phase: "",
    rangeM: 900,
    free: ["P1", "P2", "C1", "C2", "C3"].map((id) => ({ id, place: "Pad" })),
    berthId: "",
    queue: 0,
    pending: false,
    control: true,
  };
  /** `docked`: in a cargo bay. */
  const berth = query.get("berth");
  const held =
    berth === "assigned"
      ? {
          ...berths,
          phase: "assigned",
          berthId: "P1",
          approach: {
            text: "Slow down",
            distanceM: 230,
            speedMs: 22,
            offsetM: 4,
          },
        }
      : berth === "docked"
        ? {
            ...berths,
            phase: "docked",
            berthId: "C1",
            cargo: { aboard: 6, waiting: 0, flying: 0, stored: 2 },
          }
        : berth === "drive"
          ? {
              ...berths,
              station: "Jump drive",
              gate: {
                title: "Ready",
                tone: "ready" as const,
                text: "Turn to the course and charge the drive.",
                command: { id: "open" as const, text: "Charge" },
              },
            }
          : undefined;
  /** `?whole`: the whole window of a target in flight, not its card. */
  let whole = query.has("whole");
  return {
    // Only its button: the talk itself is another picture.
    chat: {
      read: () => [],
      actor: () => "me",
      head: () => undefined,
      release() {},
      send: async () => {},
    },
    ...said,
    docking: {
      ...flying,
      // The window of a selected station has it.
      read: () => (fixture()?.view.docking ? undefined : held),
    },
    objectDetails: {
      action: call("object-details-action"),
      close: () => set({ objectDetails: undefined }),
    },
    target: {
      read: () =>
        (held && fixture()?.view.docking
          ? { ...fixture()!.view, docking: held }
          : fixture()?.view) ??
        (target() === GATE
          ? {
              id: GATE,
              chip: { text: "Ready", tone: "success" as const },
              note: "Fly to the light in front of the gate.",
              rows: [
                { id: "gate-open", label: "Open the gate", allowed: true },
                { id: "fly", label: "Fly to the gate", allowed: true },
              ],
            }
          : target()
            ? {
                id: target()!,
                rows: [{ id: "fly", label: "Fly there", allowed: true }],
                docking: berths,
              }
            : undefined),
      readings: () =>
        fixture()?.readings ?? [
          { label: "To go", value: "639 m" },
          { label: "Speed", value: "0.0 m/s" },
          { label: "Sideways", value: "14 m" },
        ],
      choose: call("target-choose"),
      select: () => true,
      contacts: () =>
        [
          ["Keystone", "Station", "station"] as const,
          ["Bise", "Jump gate", "jump-gate"] as const,
          ["Depot", "Outpost", "station"] as const,
          ["Tumbe", "Outpost", "station"] as const,
        ].map(([name, kind, icon], i) => ({
          ...{ id: "contact-" + i, name, kind, icon },
          range: (0.9 + i * 1.7).toFixed(1) + " km",
        })),
      hint: () =>
        query.has("near")
          ? { id: GATE, name: "Bise", text: "Close enough to jump" }
          : undefined,
      docking: flying,
      whole: {
        read: () => whole,
        save(on) {
          whole = on;
        },
      },
    },
    view: call("view"),
    objectTip: () => tipOf(read()),
    objectAction: call("object-action"),
    enter: call("enter"),
    rename: call("rename"),
    motion: (reducedMotion) => set({ reducedMotion }),
    flash: (reducedFlash) => set({ reducedFlash }),
    effectAmount: (effectAmount) => set({ effectAmount }),
    camera: call("camera"),
    focusDestination: call("focus-destination"),
    crew: call("crew"),
    dismiss: () => set({ error: "" }),
    retry: call("retry"),
    signOut: call("sign-out"),
    combat: call("combat"),
    cruise: call("cruise"),
    supercruise: call("supercruise"),
    autopilot: call("autopilot"),
    defense: call("defense"),
    ping: call("ping"),
    lamps: call("lamps"),
    selectGroup: call("select-group"),
    selectShipWeapon: call("select-weapon"),
    warhead: call("warhead"),
    payload: call("payload"),
    lock: call("lock"),
    rearmShip: call("rearm"),
    callTow: call("call-tow"),
    patchShip: call("patch-ship"),
    cancelShipRepair: call("cancel-ship-repair"),
    repairDrones: call("repair-drones"),
    audio: (patch) => set({ audio: { ...read().audio!, ...patch } }),
    graphics: (patch) => set({ graphics: { ...read().graphics!, ...patch } }),
    localLightLimit: (localLightLimit) => set({ localLightLimit }),
    antialiasing: (patch) =>
      set({
        antialiasing: {
          ...read().antialiasing!,
          requested: { ...read().antialiasing!.requested, ...patch },
        },
      }),
    readRenderBackend: () => ({
      requested: "auto",
      active: "webgl",
      reloadRequired: false,
    }),
    renderBackend: call("backend"),
    applyRenderBackend: call("apply-backend"),
    markerBasis: () => ({ alpha: 0, scale: 0.7, heading: 0 }),
    targetFrames: (tracks) =>
      tracks.map((t) =>
        t.key === "raider"
          ? { x: 0.62, y: 0.34, size: 0.12 }
          : t.x === WAY_IN.x
            ? { x: 0.51, y: 0.95, size: 0 }
            : undefined,
      ),
    setStanding: (id, yours) => changeFaction(id, { yours }),
    setWar: (id, yourWar) => changeFaction(id, { yourWar }),
    sentinelWaypoint: call("sentinel-waypoint"),
    waypoint: call("waypoint"),
    starCourse: call("star-course"),
    ...readingActions,
    sharedEntry: { join: call("join"), review: call("review") },
    readOverlay: () =>
      read().shipHud?.fire && aim ? envelope(aim) : undefined,
    openService: (id) => {
      log("service", id);
      const close = () => {
        service = undefined;
        set({});
      };
      if (id === "inventory-operations")
        service = createServiceWindow(
          () => ({ title: "Inventory operations", rows }),
          close,
        );
      else
        void import("./services").then(({ openReviewService }) => {
          service = openReviewService(id, scene, close, () => set({}))?.display;
          set({});
        });
    },
    readService: () => service,
    closeService: () =>
      !!service && (service.close?.() || ((service = undefined), true)),
    inventory: {
      claimKit: call("claim-kit"),
      moveItem: call("move-item"),
      equipItem: call("equip-item"),
      assignHotbar: call("assign-hotbar"),
      activateHotbar: call("activate-hotbar"),
    },
  };
}
