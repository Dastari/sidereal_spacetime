/** Pages and glasses to try the interface on. Nothing here reaches the game. */
import type { GlassSize } from "@sidereal/content/screen-fit";
import type {
  BriefingKind,
  ScreenBriefing,
} from "@sidereal/content/screen-briefings";
import {
  DEVICE_GLASS,
  SCREEN_GLASS,
} from "@sidereal/content/station-screen-glass";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationWays } from "@sidereal/content/station-wayfinding";
import type { ScreenTheme, WorldScreen } from "@sidereal/content/world-screens";
import { createMachineBench, MACHINE_BENCHES } from "../machines/samples";
import { drawFirstPicture } from "../inventory";
import type { Rect } from "../layout";
import { sampleShop } from "../shop-gallery";
import type { ShipSystemsState } from "../ship-systems";
import type { CanvasUI } from "../toolkit";
import {
  drawArrowLine,
  drawNumber,
  drawRow,
  drawSignFrame,
  drawStateLine,
  type ScreenRow,
} from "./elements";
import { drawScreenGround, drawStrip } from "./frame";
import { createBerthsSource } from "./pages/berths";
import { createBriefingSource } from "./pages/briefing";
import { createMachineSource } from "./pages/machine";
import {
  createArenaSource,
  createSwitchSource,
  createVitalsSource,
} from "./pages/controls";
import { createPowerSource } from "./pages/power";
import { createServiceSource, type ServiceNow } from "./pages/ships";
import { createTradeSource } from "./pages/trade";
import { createCamerasSource } from "./pages/cameras";
import { createMapSource } from "./pages/map";
import { createShopSource } from "./pages/shop";
import type { ScreenSource } from "./sheet-view";
import type { ScreenLook } from "./themes";

/** From a thing in the hand to a wall seen across a hall. */
export const SAMPLE_SIZES = [
  { id: "hand", name: "In the hand", widthM: 0.078, heightM: 0.162 },
  { id: "panel", name: "Small wall panel", widthM: 0.42, heightM: 0.32 },
  { id: "desk", name: "Desk console", widthM: 0.62, heightM: 0.36 },
  { id: "board", name: "Public board", widthM: 1.04, heightM: 0.68 },
  { id: "wall", name: "Large wall screen", widthM: 2.4, heightM: 1.35 },
  { id: "wide", name: "Ultra wide", widthM: 3.2, heightM: 0.95 },
  { id: "machine", name: "Service hatch", widthM: 0.291, heightM: 0.097 },
  { id: "jobs", name: "Jobs board", widthM: 1.8, heightM: 1.0125 },
  { id: "side", name: "Side of the desk", widthM: 0.352, heightM: 0.362 },
  { id: "centre", name: "Pilot centre", widthM: 0.86, heightM: 0.362 },
  { id: "systems", name: "Ship systems", widthM: 0.55, heightM: 0.362 },
  { id: "cabin", name: "Cabin wall", widthM: 1.6, heightM: 0.9 },
  { id: "reader", name: "Writing desk", widthM: 0.36, heightM: 0.22 },
  { id: "custody", name: "Custody desk", widthM: 0.46, heightM: 0.27 },
  // Also exercise the narrower faces of utility equipment. They do not
  // acquire a service just by being included in this review.
  { id: "galley", name: "Galley", widthM: 0.16, heightM: 0.06 },
  { id: "cold", name: "Cold store", widthM: 0.24, heightM: 0.17 },
  { id: "locker", name: "Locker", widthM: 0.094, heightM: 0.1 },
  { id: "scanner", name: "Scanner", widthM: 0.27, heightM: 0.5 },
  { id: "vending", name: "Vending", widthM: 0.2, heightM: 0.32 },
  { id: "gantry", name: "Gantry", widthM: 0.52, heightM: 0.36 },
  { id: "wash", name: "Laundry", widthM: 0.34, heightM: 0.12 },
  { id: "bunk", name: "Bunk", widthM: 0.32, heightM: 0.22 },
  { id: "fridge", name: "Fridge", widthM: 0.26, heightM: 0.2 },
  { id: "bag", name: "Bag scanner", widthM: 0.66, heightM: 0.36 },
  {
    id: "showroom",
    name: "Showroom",
    widthM: 0.46,
    heightM: Math.hypot(0.11, 0.17) - 0.05,
  },
  { id: "arena", name: "Damage board", widthM: 4, heightM: 1.8 },
  { id: "inspect", name: "Inspection", widthM: 0.64, heightM: 0.36 },
  ...Object.entries(SCREEN_GLASS).map(([id, { widthM, heightM }]) => ({
    id,
    name: id,
    widthM,
    heightM,
  })),
  ...Object.entries(DEVICE_GLASS).map(([id, [{ widthM, heightM }]]) => ({
    id,
    name: id,
    widthM,
    heightM,
  })),
] as const satisfies readonly (GlassSize & { id: string; name: string })[];

export const SAMPLE_BRIEFINGS: Readonly<Record<BriefingKind, ScreenBriefing>> =
  {
    shipping: {
      ...{
        id: "shipping",
        kind: "shipping",
        headline: "Two freighters on the way",
      },
      map: {
        places: [
          { mark: "station", at: [0.12, 0.72], label: "Station" },
          { mark: "gate", at: [0.9, 0.2], label: "Gate" },
          { mark: "ship", at: [0.5, 0.3] },
          { mark: "ship", at: [0.55, 0.85] },
        ],
        routes: [
          [
            [0.12, 0.72],
            [0.5, 0.3],
            [0.9, 0.2],
          ],
          [
            [0.12, 0.72],
            [0.55, 0.85],
            [0.95, 0.75],
          ],
        ],
      },
      facts: [
        { label: "Next one in", value: "2 h 10 min" },
        { label: "It brings", value: "Iron, glass" },
        { label: "Way", value: "Clear", tone: "good" },
      ],
      note: "Freighters call twice a day. Shops fill their shelves from them, so prices fall for an hour after one has docked.",
    },
    pirates: {
      ...{
        id: "pirates",
        kind: "pirates",
        headline: "Pirates near the ice field",
      },
      tone: "danger",
      map: {
        places: [
          { mark: "danger", at: [0.66, 0.42], radius: 0.2, label: "Pirates" },
          { mark: "station", at: [0.14, 0.76], label: "Station" },
          { mark: "gate", at: [0.88, 0.86], label: "Gate" },
        ],
        routes: [
          [
            [0.14, 0.76],
            [0.88, 0.86],
          ],
        ],
      },
      facts: [
        { label: "Seen today", value: "3", tone: "danger" },
        { label: "Ships", value: "Small" },
        { label: "Last seen", value: "40 min ago" },
      ],
      note: "They wait where the ice hides them from radar. Patrols go past every two hours.",
    },
    lost: {
      ...{ id: "lost", kind: "lost", headline: "One freighter is missing" },
      tone: "warning",
      map: {
        places: [
          { mark: "area", at: [0.6, 0.45], radius: 0.16, label: "Search here" },
          { mark: "station", at: [0.12, 0.2], label: "Station" },
        ],
        routes: [
          [
            [0.12, 0.2],
            [0.4, 0.4],
          ],
        ],
      },
      facts: [
        { label: "Last signal", value: "Yesterday" },
        { label: "Crew", value: "Safe", tone: "good" },
        { label: "Cargo", value: "Still aboard" },
      ],
    },
    security: {
      ...{
        id: "security",
        kind: "security",
        headline: "Watch the freight hall",
      },
      tone: "warning",
      facts: [
        { label: "Stolen", value: "4 crates", tone: "warning" },
        { label: "When", value: "At night" },
        { label: "Guards", value: "2" },
      ],
      note: "Somebody opens crates while the lights are low. Ask for a pass when you do not know a face.",
    },
    schedule: {
      ...{
        id: "schedule",
        kind: "schedule",
        headline: "Work on the lower deck",
      },
      facts: [
        { label: "Smelter", value: "Open", tone: "good" },
        { label: "Freight hall", value: "Until 18:00" },
        { label: "Lift 2", value: "Repair", tone: "warning" },
      ],
    },
  };

export const SAMPLE_PAGES = [
  { id: "shop", name: "Shop" },
  { id: "jobs", name: "Job board" },
  { id: "power", name: "Ship power" },
  { id: "switches", name: "Station power" },
  { id: "drones", name: "Drone console" },
  { id: "scores", name: "Damage board" },
  { id: "vitals", name: "Bedside monitor" },
  { id: "berths", name: "Berths" },
  { id: "machine", name: "Smelter" },
  { id: "machine-lanes", name: "Smelter with lanes" },
  { id: "ships", name: "Service desk" },
  { id: "ships-wait", name: "Service desk, at work" },
  { id: "trade", name: "Trade desk" },
  { id: "bridge", name: "Switches of a ship" },
  { id: "cameras", name: "Cameras" },
  { id: "map", name: "Map" },
  { id: "briefing-shipping", name: "Briefing: shipping" },
  { id: "briefing-pirates", name: "Briefing: pirates" },
  { id: "briefing-lost", name: "Briefing: lost ships" },
  { id: "briefing-security", name: "Briefing: security" },
  { id: "briefing-schedule", name: "Briefing: work plan" },
  { id: "unread", name: "Briefing, not read yet" },
] as const;

function samplePower(
  change: () => void,
  names = ["Main port", "Main starboard", "Turn bow", "Turn stern"],
  off = 3,
) {
  const engines = names.map((label, i) => ({
    id: "engine-" + i,
    label,
    enabled: true,
    connected: i !== off,
  }));
  let fuelL = 620;
  const state = (): ShipSystemsState => ({
    ...{ ready: true, name: "Ship", status: "", error: "", pending: "" },
    ...{ budget: [], issues: [], engines, canInspect: true },
    readings: [{ label: "Hottest drive", value: "60%" }],
    instruments: [
      {
        id: "port",
        mountId: "mount:engine-0",
        name: "Drive 1",
        figures: [
          { label: "Engine heat", value: "60%", meter: 0.6 },
          { label: "Thrust", value: "25%", meter: 0.25 },
        ],
      },
    ],
    fuel: {
      ...{ shipId: "ship", remainingL: fuelL, capacityL: 1000, hasTank: true },
      ...{ tankDestroyed: false, canRefuel: true },
      ...{ canisterFuelL: 0, canisterCount: 0 },
      sale: { stationId: "station", stationName: "Station", credits: 2400 },
    },
    repair: {
      ...{ stationId: "station", stationName: "Station", repairs: 9 },
      ...{ possible: 9, possibleCredits: 340, affordable: 9, credits: 340 },
      ...{
        seconds: 90,
        goods: [{ name: "Alloy sheet", quantity: 6 }],
        short: [],
      },
    },
    quantum: {
      ...{ shipId: "ship", fuelL: 40, capacityL: 120, tankDestroyed: false },
      ...{ canFill: true, canisterL: 20, canisters: 1, canisterId: "canister" },
    },
  });
  return createPowerSource(
    state,
    () => ({
      madeKw: 480,
      ratedKw: 480,
      usedKw: engines.filter((e) => e.connected).length * 104,
    }),
    {
      power(id, connected) {
        engines.find((e) => e.id === id)!.connected = connected;
        change();
      },
      buyFuel(litres) {
        fuelL += litres;
        change();
      },
      ...{ buyRepair() {}, fillQuantum() {}, refuel() {} },
    },
    {
      ...{ change, window() {} },
      trend: (now) => ({
        ...{ most: 30, label: "Last 2 min" },
        values: Array.from({ length: 24 }, (_, i) =>
          i < 9 ? 0.43 : i < 13 ? 0.87 : i < 15 ? 1.08 : i < 23 ? 0.65 : now,
        ),
      }),
    },
  );
}

export function sampleSource(id: string, change: () => void): ScreenSource {
  if (id === "power") return samplePower(change);
  // The names that the parts of a ship really have.
  if (id === "bridge")
    return samplePower(
      change,
      [
        "Port main drive 1",
        "Starboard main drive 1",
        "Bow port thruster",
        "Bow starboard thruster",
      ],
      1,
    );
  if (id === "ships" || id === "ships-wait") {
    let answer: ServiceNow["answer"];
    let made = false;
    const pending = id === "ships-wait";
    const order = () => {
      answer = pending
        ? undefined
        : { text: "The drones of the station begin" };
      if (made) change();
    };
    const service = (litres: number, parts: number) => [
      ...[litres > 300 ? 250 : 0, litres].flatMap((l, i) =>
        l
          ? {
              ...{ id: "fuel-" + i, run: order },
              label: i ? "Fill the tank" : "Some fuel",
              cells: [`${l} L`, `${Math.ceil(l / 4)} cr`],
            }
          : [],
      ),
      ...(parts
        ? [
            {
              ...{ id: "repair", label: "Repair", run: order },
              cells: [`${parts} repairs`, `${parts * 38} cr`],
            },
          ]
        : []),
    ];
    const source = createServiceSource(
      sampleSource("berths", change),
      () => ({
        ...{ place: "Service", purse: "2,400 cr", answer, pending },
        ships: [
          {
            ...{ id: "a", name: "Wayfarer", berth: "2A" },
            state: { word: "Damaged", tone: "danger" },
            services: service(380, 9),
          },
          {
            ...{ id: "b", name: "Heron", berth: "4B" },
            state: { word: "Low on fuel", tone: "warning" },
            services: service(740, 0),
          },
          {
            ...{ id: "c", name: "Curlew", berth: "5A" },
            ...{ state: { word: "Ready", tone: "good" }, services: [] },
          },
          {
            ...{ id: "d", name: "Albatross", berth: "1B" },
            state: { word: "Damaged", tone: "danger" },
            services: service(420, 3),
          },
        ],
      }),
      () => made && change(),
    );
    // Its first order stays on its way.
    if (pending) source.sheet().table!.rows[0]!.action!.menu![0]!.run!();
    made = true;
    return source;
  }
  if (id === "trade") {
    const { view, actions } = sampleShop({ invalidate: change }, "weapons");
    return createTradeSource(view, actions, { change, window: change });
  }
  if (id === "switches") {
    let on = true;
    return createSwitchSource(
      () => ({
        title: "Station power",
        ready: true,
        pending: "",
        error: "",
        meters: [],
        alerts: [],
        entries: [],
        decks: [],
        runs: [],
        breakers: [
          {
            id: "market",
            name: "Market",
            on,
            state: on ? "On" : "Off",
            tone: on ? "good" : "off",
          },
        ],
      }),
      (_, next) => {
        on = next;
        change();
      },
      { window() {}, change },
    );
  }
  if (id === "vitals")
    return createVitalsSource(() => ({
      health: 78,
      maxHealth: 100,
      radiationDose: 16,
      radiationExposed: false,
    }));
  if (id === "drones" || id === "scores") {
    let standing = 0,
      endlessAmmo = false;
    return createArenaSource(
      () => ({
        standing,
        room: 10 - standing,
        wave: 0,
        endlessAmmo,
        scores: [],
        falls: [],
        armour: [{ value: "none", label: "None" }],
      }),
      {
        spawn: (order) => {
          standing += order.count;
          change();
        },
        clear: () => {
          standing = 0;
          change();
        },
        ammo: (on) => {
          endlessAmmo = on;
          change();
        },
        collect() {},
        close() {},
      },
      { change, window() {} },
      id === "scores" ? "scores" : "setup",
    );
  }
  if (id === "berths")
    return createBerthsSource(() =>
      Array.from({ length: 9 }, (_, i) => ({
        ...{ id: "berth-" + i, name: `${1 + (i % 5)}${i < 5 ? "A" : "B"}` },
        now: {
          berthId: "berth-" + i,
          state: i % 3 === 1 ? "free" : i === 5 ? "leaving" : "docked",
          ...(i % 3 !== 1 && {
            shipName: ["Wren", "Heron", "Albatross"][i % 3],
          }),
          ...(i === 5 && { tone: "warn" }),
        } as const,
      })),
    );
  if (id === "map")
    return createMapSource(
      stationWays(KEYSTONE_PLAN),
      { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
      () => {},
      { change },
    );
  if (id === "cameras") {
    let chosen = "in:hold";
    const wired = new Set(["in:airlock", "in:hold", "gun:roof"]),
      all = [
        { id: "in:airlock", name: "Airlock" },
        { id: "in:hold", name: "Cargo hold" },
        { id: "out:airlock", name: "Outside the airlock" },
        { id: "gun:roof", name: "Roof" },
      ];
    return createCamerasSource(
      () => ({
        ...{ chosen, state: chosen === "gun:roof" ? "no-signal" : "live" },
        cameras: all.filter((camera) => wired.has(camera.id)),
      }),
      {
        choose: (next) => ((chosen = next), change()),
        wirable: () => all.map((c) => ({ ...c, wired: wired.has(c.id) })),
        wire(camera, on) {
          if (on) wired.add(camera);
          else wired.delete(camera);
          change();
        },
      },
      { change },
    );
  }
  if (id === "machine") {
    const bench = createMachineBench(MACHINE_BENCHES["small-smelter"]);
    return createMachineSource(
      () => ({ view: bench.view(), actions: bench.actions }),
      () => ({}),
      {
        ...{ change, window() {} },
      },
    );
  }
  if (id === "machine-lanes") {
    const small = MACHINE_BENCHES["small-smelter"],
      benches = [
        createMachineBench(MACHINE_BENCHES["belted-smelter"]),
        createMachineBench({ ...small, target: "nickel-ingot" }),
        createMachineBench({
          ...{ ...small, target: "glass", output: { glass: 36 } },
        }),
      ],
      orders = [
        { batches: 0, done: 0, active: true, paused: false },
        { batches: 2, done: 0, active: true, paused: false },
        { batches: 4, done: 4, active: false, paused: false },
      ];
    for (let i = 0; i < 64; i++) benches[0]!.tick();
    let shown = 0;
    return createMachineSource(
      () => {
        const views = benches.map((bench, i) => ({
          ...bench.view(),
          ...{ name: "Smelter", order: orders[i]! },
        }));
        return {
          view: views[shown]!,
          actions: {
            choose() {},
            start: () => (orders[shown]!.active = true),
            pause: (paused) => (orders[shown]!.paused = paused),
            cancel: () => (orders[shown]!.active = false),
          },
          lanes: { views, shown, pick: (i) => void (shown = i) },
        };
      },
      () => ({
        item: (id) => ({
          draw: (ui: CanvasUI, r: Rect) =>
            drawFirstPicture(ui, [inventoryDefinition(id)], r),
        }),
      }),
      { ...{ change, window() {} } },
    );
  }
  if (id === "unread" || id.startsWith("briefing-")) {
    const briefing =
      SAMPLE_BRIEFINGS[
        (id === "unread" ? "pirates" : id.slice(9)) as BriefingKind
      ];
    return createBriefingSource(briefing, {
      reading: () =>
        id === "unread" ? { state: "unread" } : { state: "read", briefing },
      ...{ change, read() {}, showOnMap: () => () => {} },
    });
  }
  const jobs = id === "jobs",
    sample = sampleShop(
      { invalidate: change },
      jobs ? "orion-quartermaster" : "weapons",
    );
  return createShopSource(sample.view, sample.actions, {
    ...{ change, jobsOnly: jobs, window() {} },
  });
}

export const sampleScreen = (
  size: GlassSize,
  theme: ScreenTheme,
  page: string,
  viewer: WorldScreen["viewer"] = "own",
): WorldScreen => ({
  ...{ id: `sample-${page}`, deck: 0, room: "", at: [0, 0, 1.5] },
  owner: { kind: "station", id: "sample" },
  ...{ facingDeg: 0, leanDeg: 0, shape: "flat", brightness: 1 },
  ...{ widthM: size.widthM, heightM: size.heightM, pixelsWide: 512, readM: 1 },
  ...{ theme, viewer },
  shows: { kind: "page", page },
});

/** Signs made of the same elements, in units of a hundredth of a metre. */
export const SAMPLE_SIGNS = {
  door: {
    ...{ widthM: 1.5, heightM: 0.42 },
    draw(ui: CanvasUI, look: ScreenLook) {
      const { width: w, height: h } = ui;
      drawScreenGround(ui, look, { x: 0, y: 0, w, h });
      drawStrip(
        ui,
        look,
        { x: 0, y: 0, w, h: h * 0.62 },
        { title: "Smelter", size: 20, edge: 4 },
      );
      drawStateLine(
        ui,
        { x: 0, y: h * 0.66, w, h: h * 0.34 },
        { text: "Open to all", tone: "good" },
      );
    },
  },
  guide: {
    ...{ widthM: 2.4, heightM: 0.9 },
    draw(ui: CanvasUI, look: ScreenLook) {
      const { width: w, height: h } = ui,
        rows: readonly ScreenRow[] = [
          { arrowDeg: 0, label: "Cargo bay", code: "C1", value: "35 m" },
          { arrowDeg: 270, label: "Hangar 1", code: "H1", value: "60 m" },
          { label: "Lift 2", code: "L2", struck: true, tone: "warning" },
        ];
      drawScreenGround(ui, look, { x: 0, y: 0, w, h });
      drawSignFrame(ui, { x: 0, y: 0, w, h });
      rows.forEach((row, i) =>
        drawRow(
          ui,
          { x: 9, y: 9 + i * ((h - 18) / 3), w: w - 18, h: (h - 18) / 3 - 3 },
          row,
        ),
      );
    },
  },
  exit: {
    ...{ widthM: 2.4, heightM: 0.6 },
    draw(ui: CanvasUI, look: ScreenLook) {
      const { width: w, height: h } = ui;
      drawScreenGround(ui, look, { x: 0, y: 0, w, h });
      drawSignFrame(ui, { x: 0, y: 0, w, h });
      drawArrowLine(
        ui,
        { x: w * 0.55, y: h * 0.28, w: w * 0.4, h: h * 0.44 },
        { to: "right", t: 1 },
      );
      drawNumber(
        ui,
        { x: 10, y: 7, w: w * 0.45, h: h - 14 },
        { value: "Exit", word: "40 m" },
      );
    },
  },
} as const;
