/**
 * The build view (#699): a player lays belts, crates and a smelter on the metre
 * grid of a cargo room. The rules are those of the server, which checks the whole
 * plan again and takes the price. Nothing changes until it has answered.
 */
import { actionText, nameText } from "@sidereal/canvas-ui/kit";
import {
  cranesOf,
  isOverhead,
  assembly,
  machineEnds,
  readCranes,
} from "@sidereal/sim/factory-overhead";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import { recipeOf, type FloorState } from "@sidereal/sim/factory-floor";
import { craneReaches } from "@sidereal/sim/crane";
import { standsOnCargoGrid } from "@sidereal/sim/grid-storage";
import { gameAudio } from "./game-audio";
import { constructionInstances } from "@sidereal/net/visited-ship";
import {
  createBuildLineView,
  type BuildLineState,
  type BuildTool,
} from "@sidereal/canvas-ui/build-line";
import { FACILITY_NAMES, machineName } from "@sidereal/canvas-ui/machines";
import { holdPointer } from "@sidereal/canvas-ui/canvas-overlay";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import type { Heading } from "@sidereal/content/conveyor";
import type { Bill } from "@sidereal/content/industry-core";
import { machineLayout } from "@sidereal/content/factory";
import {
  canUseHullPlanSize,
  normalizeHighestPlan,
} from "@sidereal/sim/hull-plans";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { StationPoint } from "@sidereal/content/station-plan";
import { tables, type DbConnection } from "@sidereal/net";
import type { LinePlan } from "@sidereal/render";
import {
  connectionNotices,
  FloorIndex,
  planRun,
  surfaceM,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import {
  addBills,
  BUILD_KINDS,
  BUILD_LEVELS,
  BUILD_MACHINES,
  BUILD_PRICES,
  buildRooms,
  cargoBoxes,
  ONLY_OWNER_DISMANTLES,
  createBuildSite,
  inBox,
  isMachineKind,
  MAX_BUILD_EDITS,
  pieceAt,
  roomFits,
  snapFixture,
  snapTank,
  type BeltEnd,
  type BuildDraft,
  type BuildEdit,
  type BuildKind,
  type BuildRoom,
  type BuildSite,
} from "@sidereal/sim/factory-build";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import { lineObstacles, withLines } from "@sidereal/sim/factory-line-designs";
import {
  machineBudget,
  type MachineBudget,
} from "@sidereal/sim/machine-budget";
import {
  prefabToShipMetres,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import { carriedStacks } from "./carried-goods";
import { activeCharacter } from "./character-roster";
import { shipCargoRows } from "./cargo-service";
import { furnishingPlanePoint, type FurnishingRay } from "./furnishing-drag";
import { createOperationId } from "./operation-id";
import { prefabShipOf } from "./prefab-objects";

export interface BuildLineRenderer {
  cargoRay(
    x: number,
    y: number,
  ): (FurnishingRay & { floor: number }) | undefined;
  planLine(plan: LinePlan | undefined): void;
}
export interface BuildLineHost {
  canvas: HTMLCanvasElement;
  renderer(): BuildLineRenderer | undefined;
  /** A window lies under the pointer. */
  blocked(): boolean;
}

type Tool = BuildKind | "take" | "unmount" | "job";
const goodsName = (id: string, n: number) => {
  const name = (inventoryDefinition(id)?.name ?? id).toLowerCase();
  return n === 1 || / ore$/.test(name) ? name : name + "s";
};
const goodsText = (bill: Bill) =>
  Object.entries(bill)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => `${n} ${goodsName(id, n)}`)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");
/** What anything here is paid with. */
const METALS = Object.keys(addBills(Object.values(BUILD_PRICES)));
/** "16 iron, 4 copper": the button has no room for more. */
const shortPrice = (bill: Bill) =>
  goodsText(bill)
    .replace(/ (ingot|cathode)s?/g, "")
    .replace(" and ", ", ");
const TOOLS: readonly BuildTool[] = [
  {
    id: "belt",
    name: "Belt",
    text: goodsText(BUILD_PRICES.belt) + " each",
    icon: "move",
  },
  {
    id: "ramp",
    name: "Ramp or lift",
    short: "Ramp",
    text: goodsText(BUILD_PRICES.ramp),
    icon: "arrow-up-down",
  },
  {
    id: "splitter",
    name: "Splitter",
    text: goodsText(BUILD_PRICES.splitter),
    icon: "split",
  },
  {
    id: "merger",
    name: "Merger",
    text: goodsText(BUILD_PRICES.merger),
    icon: "merge",
  },
  {
    id: "crate",
    name: "Crate",
    text: goodsText(BUILD_PRICES.crate),
    icon: "crate",
  },
  {
    id: "tank",
    name: "Liquid tank",
    short: "Tank",
    text: goodsText(BUILD_PRICES.tank),
    icon: "droplet",
  },
  {
    id: "take",
    name: "Take away",
    text: "Gives its materials back",
    icon: "trash",
  },
];
const sizeGroup = { sm: "Small", md: "Medium", lg: "Large", xl: "XL" };
const machines: BuildTool[] = BUILD_KINDS.filter(isMachineKind).map((id) => {
  const { facility, size, family } = BUILD_MACHINES[id];
  const { lanes, widthM, depthM } = machineLayout(facility, size);
  const icons = {
    smelter: "smelter",
    press: "hammer",
    refinery: "flask",
    polymer: "layers",
    fabricator: "fabricator",
    moduleFabricator: "fabricator",
    heavyFabricator: "fabricator",
    composite: "layers",
    vat: "flask",
    recycler: "recycle",
  } as const;
  return {
    id,
    family,
    group: sizeGroup[size],
    name: machineName(facility, size),
    short: FACILITY_NAMES[facility],
    text: goodsText(BUILD_PRICES[id]).replace(" and ", ", "),
    compactPrice: shortPrice(BUILD_PRICES[id]),
    icon: icons[family],
    picture: `/assets/factory/icons/${facility}-${size}.webp`,
    get detail() {
      return `${widthM} × ${depthM} m · ${lanes} ${lanes === 1 ? "lane" : "lanes"} · ${machineNumbers(facility).powerKw * lanes} kW`;
    },
    // Stock ships with the floor and services to run this bank. The live
    // room check below also accounts for cargo, crew and other machines.
    hint:
      size !== "xl"
        ? undefined
        : widthM <= 3
          ? "Bastion side holds · Albatross freight or reserve"
          : "Albatross freight lock bay",
  };
});
const high: BuildTool[] = [
  {
    id: "bridge",
    name: "Bridge crane",
    group: "High",
    icon: "move",
    detail: "6 × 6 m · 24 kW · lifts 1,000 kg",
    text: shortPrice(BUILD_PRICES.bridge),
  },
  {
    id: "jib",
    name: "Jib crane",
    group: "High",
    icon: "rotate-cw",
    detail: "4 m reach · 8 kW · lifts 300 kg",
    text: shortPrice(BUILD_PRICES.jib),
  },
  {
    id: "walk",
    name: "Narrow walk",
    group: "High",
    icon: "layers",
    detail: "3 × 1 m · steep stairs and rails",
    text: shortPrice(BUILD_PRICES.walk),
  },
  {
    id: "stairs",
    name: "Wide walk",
    group: "High",
    icon: "layers",
    detail: "3 × 2 m · stairs and rails",
    text: shortPrice(BUILD_PRICES.stairs),
  },
  {
    id: "unmount",
    name: "Take down",
    group: "High",
    icon: "trash",
    text: "Return all materials for this walkway or crane",
  },
  {
    id: "job",
    name: "Crane job",
    group: "Job",
    icon: "crate",
    text: "Pick up from a cargo grid",
  },
];
const allTools = [...TOOLS, ...machines, ...high];
/** Where belts of each level lie. */
const LEVELS = [
  "On the deck",
  "Above the belts on the deck",
  "People walk under it",
] as const;
const NOTES = {
  line: "A whole line fits here: crate, belt, smelter, belt, crate.",
  smelter:
    "A single smelter fits here, filled and emptied by hand. A line with crates and belts takes a hold of 6 × 8 m, as the ship builder has it, without other crates in the way.",
  nothing: "This room is too small, or too full, for a smelter.",
} as const;

const pieceNames = {
  bridge: ["a bridge crane", "bridge cranes"],
  jib: ["a jib crane", "jib cranes"],
  walk: ["a narrow walkway", "narrow walkways"],
  stairs: ["a wide walkway", "wide walkways"],
  belt: ["1 belt", "belts"],
  ramp: ["a ramp or lift", "ramps or lifts"],
  splitter: ["a splitter", "splitters"],
  merger: ["a merger", "mergers"],
  crate: ["a crate", "crates"],
  smelter: ["a smelter", "smelters"],
  press: ["a press", "presses"],
  refinery: ["a refinery", "refineries"],
  polymer: ["a polymer plant", "polymer plants"],
  fabricator: ["a parts fabricator", "parts fabricators"],
  moduleFabricator: ["a module fabricator", "module fabricators"],
  heavyFabricator: ["a heavy fabricator", "heavy fabricators"],
  recycler: ["a recycler", "recyclers"],
  composite: ["a composite fabricator", "composite fabricators"],
  vat: ["a plant vat", "plant vats"],
  tank: ["a liquid tank", "liquid tanks"],
} as const;
/** `3 belts, a crate and a smelter` */
export function piecesText(kinds: readonly BuildKind[]) {
  const parts = BUILD_KINDS.flatMap((kind) => {
    const n = kinds.filter((k) => k === kind).length;
    if (!n) return [];
    const machine = isMachineKind(kind) ? BUILD_MACHINES[kind] : undefined;
    const [one, many] =
      pieceNames[isMachineKind(kind) ? BUILD_MACHINES[kind].family : kind];
    if (machine && machine.size !== "sm") {
      const size = sizeGroup[machine.size];
      const adjective = size === "XL" ? size : size.toLowerCase();
      return [
        n === 1
          ? `${size === "XL" ? "an" : "a"} ${adjective} ${one.slice(2)}`
          : `${n} ${adjective} ${many}`,
      ];
    }
    return [n === 1 ? one : `${n} ${many}`];
  });
  const last = parts.pop() ?? "";
  return parts.length ? `${parts.join(", ")} and ${last}` : last;
}
/** What new machines draw from the ship while they work. */
const powerText = (added: BuildDraft["added"]) => {
  const kw = added.reduce((sum, { kind }) => {
    const machine = isMachineKind(kind) ? BUILD_MACHINES[kind] : undefined;
    return (
      sum +
      (machine
        ? machineNumbers(machine.facility).powerKw *
          machineLayout(machine.facility, machine.size).lanes
        : 0)
    );
  }, 0);
  return kw ? `. Needs ${kw} kW at work` : "";
};
/** What the plan leaves without a joint. It can be built like that, and gone on with. */
const LOOSE = {
  open: "It fits, but a belt still ends at nothing",
  wall: "It fits, but a wall stands at the end of a belt",
  "head-on": "It fits, but two belts run into each other",
  "side-on": "It fits, but a belt meets the side of another. Use a merger",
  "passes-over": "It fits, but the belts lie on two levels. Use a ramp",
} as const;
function looseText({ layout, added }: BuildDraft) {
  const mine = new Set(added.map(({ id }) => id));
  const loose = connectionNotices(new FloorIndex(layout)).find(
    ({ owner, other }) => mine.has(owner) || mine.has(other ?? ""),
  );
  return loose && LOOSE[loose.code];
}
const only = (layout: FactoryLayout, ids: ReadonlySet<string>) => ({
  ...layout,
  overhead: layout.overhead?.filter((a) => ids.has(a.id)),
  tanks: layout.tanks?.filter(({ id }) => ids.has(id)),
  pieces: layout.pieces.filter(({ id }) => ids.has(id)),
  machines: layout.machines.filter(({ id }) => ids.has(id)),
  stores: layout.stores.filter(({ id }) => ids.has(id)),
});
/** A piece by itself, for a place where it cannot be. */
function alone(edit: BuildEdit): Partial<FactoryLayout> {
  if (edit.do === "take" || edit.do === "tank" || edit.do === "unmount")
    return {};
  if ("level" in edit) {
    const { do: kind, x, y, level, turns } = edit;
    const piece = { id: "not", x, y, level, turns };
    return { pieces: [{ ...piece, kind: kind === "ramp" ? "ramp-up" : kind }] };
  }
  if (edit.do === "belt") {
    const [from, to] = [edit.from, edit.to].map(([x, y, level = 0]) => ({
      x,
      y,
      level,
    }));
    const at = { x0: from!.x, y0: from!.y, x1: from!.x, y1: from!.y };
    const reach = 64;
    const layout = {
      ...emptyLayout(0, 0),
      bounds: {
        x0: at.x0 - reach,
        y0: at.y0 - reach,
        x1: at.x1 + reach,
        y1: at.y1 + reach,
      },
    };
    const { pieces } = planRun(layout, from!, to!, (n) => "not" + n, {
      flat: from!.level === to!.level,
    });
    return { pieces };
  }
  const spot = { id: "not", x: edit.x, y: edit.y, turns: edit.turns };
  if (edit.do === "crate") return { stores: [spot] };
  if (isOverhead(edit.do))
    return { overhead: [assembly(edit.do, "not", edit.x, edit.y, edit.turns)] };
  const { facility, size } = BUILD_MACHINES[edit.do];
  return { machines: [{ ...spot, facility, size }] };
}

type Mine = readonly { definitionId: string; quantity: number }[];
/** What the plan costs, against what the player carries and what lies in the
 * crates of this room. Carried metal is used first. */
export function priceOf(
  draft: BuildDraft,
  paid: Record<string, Bill>,
  mine: Mine,
  crates: Bill = {},
) {
  const back = addBills(draft.back.map((id) => paid[id] ?? {}));
  const due: Bill = {};
  const gain: Bill = {};
  for (const id of new Set([
    ...Object.keys(draft.cost),
    ...Object.keys(back),
  ])) {
    const n = (draft.cost[id] ?? 0) - (back[id] ?? 0);
    if (n > 0) due[id] = n;
    if (n < 0) gain[id] = -n;
  }
  const carried = (id: string) =>
    mine
      .filter(({ definitionId }) => definitionId === id)
      .reduce((sum, { quantity }) => sum + quantity, 0);
  const missing: Bill = {};
  for (const [id, n] of Object.entries(due)) {
    const short = n - carried(id) - (crates[id] ?? 0);
    if (short > 0) missing[id] = short;
  }
  const has = (where: string, count: (id: string) => number) => {
    const metal = Object.fromEntries(METALS.map((id) => [id, count(id)]));
    return goodsText(metal) && `${where}: ${shortPrice(metal)}`;
  };
  const metal = METALS.some((id) => carried(id) || crates[id])
    ? [has("In crates", (id) => crates[id] ?? 0), has("Carried", carried)]
        .filter(Boolean)
        .join(". ")
    : "Use metal from your bag, a line crate or a crate fully on this hold’s cargo grid.";
  const text = [
    goodsText(due) && "Costs " + goodsText(due),
    goodsText(gain) && "Gives back " + goodsText(gain),
  ]
    .filter(Boolean)
    .join(". ");
  return { text, metal, missing: goodsText(missing) };
}

export function openBuildLineService(
  connection: DbConnection,
  close: () => void,
  invalidate: () => void,
  host: BuildLineHost,
): { display: CanvasServiceView; dispose: () => void } {
  const { db, reducers } = connection;
  const { canvas } = host;
  let tool: Tool = "belt";
  let turns: Heading = 0;
  /** Where belts are laid now. */
  let level = 0;
  let edits: BuildEdit[] = [];
  /** The pointer, in metres of the ship, and where it was pressed. */
  let pointer: StationPoint | undefined;
  let pressed: { id: number; at: StationPoint; level: number } | undefined;
  let pending = false;
  let refused = "";
  /** What was just built, until something new is chosen or planned. */
  let built = "";
  let disposed = false;
  /** Where the last piece was put. The pointer still rests there: until it moves on,
   * nobody asks whether a second one fits on top of the first. */
  let put = "";

  // --------------------------------------------------------------- the room
  let ship: ReturnType<typeof prefabShipOf>;
  let rooms: BuildRoom[] = [];
  let frame: ReturnType<typeof prefabWalkFrame> | undefined;
  let budget: MachineBudget | undefined;
  let read: { document?: string; furnishings?: string } = {};
  function shipHere(shipId: string) {
    const row = constructionInstances(db).find(({ id }) => id === shipId);
    const document = row?.documentJson;
    const furnishings = row?.furnishingsJson;
    if (document !== read.document || furnishings !== read.furnishings) {
      read = { document, furnishings };
      ship = prefabShipOf(document, furnishings);
      rooms = ship ? buildRooms(ship.doc, ship.catalog) : [];
      frame = undefined;
      budget = ship && machineBudget(ship.doc, ship.catalog.revision);
    }
    return ship;
  }
  type Place = {
    instanceId: string;
    room: BuildRoom;
    deckId: string;
    site: BuildSite;
    seenJson: string;
    paid: Record<string, Bill>;
    /** The machines that only the owner of the ship may take away. */
    kept: string[];
    /** All that stands in the room, without the people in it. */
    standing: string;
  };
  let place: Place | undefined;
  let placeKey = "";
  let placedMs = -Infinity;
  /** What fits, by room: worked out once, while no line stands in it. */
  const fits = new Map<string, string>();
  /** The room the player stands in, or why there is none. */
  function here(): Place | string {
    const actor = connection.isActive ? activeCharacter(db) : undefined;
    const visit =
      actor?.connected &&
      [...db.ownConstructionLocation.iter()].find(
        (v) => v.characterId === actor.id && v.instanceId === actor.shipId,
      );
    if (!actor || !visit || !shipHere(actor.shipId))
      return "Board a ship to build a line";
    if (!rooms.length) return "This ship has no cargo room for a line";
    const { deckId } = visit;
    const elevation = [...db.ownConstructionDecks.iter()].find(
      ({ id }) => id === deckId,
    )?.elevation;
    const { localX, localY } = actor;
    const room = rooms.find((r) => !elevation && inBox(r, localX, localY));
    if (!room)
      return locked() ?? tooBig() ?? "Go into a cargo room to build a line";
    const lines = [...db.visibleFactoryLines.iter()]
      .filter((row) => row.instanceId === actor.shipId && row.deckId === deckId)
      .map((row) => ({
        row,
        layout: JSON.parse(row.layoutJson) as FactoryLayout,
      }));
    const mine = lines.find(({ row, layout: { bounds } }) =>
      inBox(
        room,
        row.x + (bounds.x0 + bounds.x1) / 2,
        row.y + (bounds.y0 + bounds.y1) / 2,
      ),
    );
    const crates = shipCargoRows(connection, actor.shipId, deckId);
    const key = JSON.stringify([
      actor.shipId,
      deckId,
      room.id,
      read.document?.length,
      read.furnishings,
      lines.map(({ row }) => [row.id, row.layoutJson, row.paidJson]),
      crates.map((c) => [c.id, c.x, c.y, c.quarterTurns, c.baseZM]),
      [localX, localY].map((n) => Math.round(n * 5)),
    ]);
    const now = performance.now();
    // Somebody who walks changes it many times in a second.
    const walking =
      place?.instanceId === actor.shipId &&
      place.deckId === deckId &&
      place.room.id === room.id &&
      place.seenJson === (mine?.row.layoutJson ?? "") &&
      now - placedMs < 250;
    if (place && (key === placeKey || walking)) return place;
    placeKey = key;
    placedMs = now;
    const { doc, catalog, furnishings } = ship!;
    frame ??= prefabWalkFrame(doc, catalog, furnishings);
    const things = cargoBoxes(doc, crates);
    const others = lines.filter((line) => line !== mine);
    const site = createBuildSite({
      room,
      line: mine && { x: mine.row.x, y: mine.row.y, layout: mine.layout },
      frame: withLines(frame, [
        ...things.map(({ x0, y0, x1, y1 }, i) => ({
          id: "crate:" + i,
          definitionId: "cargo",
          vertices: [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ] as [number, number][],
        })),
        ...others.flatMap(({ row, layout }) =>
          lineObstacles(row.id, layout, [row.x, row.y]),
        ),
      ]),
      builder: [localX, localY],
      people: [[localX, localY]],
      things,
      elsewhere: others.map(({ layout }) => layout),
      budget,
    });
    if (place?.room.id !== room.id) {
      edits = [];
      // Machines begin with their belts along the room, not into its walls.
      turns = room.y1 - room.y0 > room.x1 - room.x0 ? 1 : 0;
    }
    if (mine)
      fits.set(
        room.id,
        "All of a piece's price comes back when you take it away.",
      );
    else if (!fits.has(room.id)) fits.set(room.id, NOTES[roomFits(site)]);
    place = {
      instanceId: actor.shipId,
      room,
      deckId,
      site,
      seenJson: mine?.row.layoutJson ?? "",
      paid: JSON.parse(mine?.row.paidJson ?? "{}"),
      kept:
        mine && !mine.row.mayOrder
          ? mine.layout.machines.map(({ id }) => id)
          : [],
      standing: JSON.stringify([
        room.id,
        read.document?.length,
        read.furnishings,
        lines.map(({ row }) => [row.id, row.layoutJson]),
        crates.map((c) => [c.id, c.x, c.y, c.quarterTurns, c.baseZM]),
      ]),
    };
    return place;
  }

  // --------------------------------------------------------------- the plan
  const lineAt = ({ site }: Place, [x, y]: StationPoint): StationPoint => [
    x - site.at[0],
    y - site.at[1],
  ];
  const cell = ([x, y]: StationPoint): StationPoint => [
    Math.floor(x),
    Math.floor(y),
  ];
  const isDeckFixture = (t: Tool) =>
    isOverhead(t) ||
    t === "unmount" ||
    t === "crate" ||
    t === "tank" ||
    Object.hasOwn(BUILD_MACHINES, t);
  /** Crates, tanks and machines always stand on the deck. */
  const levelNow = () => (isDeckFixture(tool) ? 0 : level);
  const beltEnd = ([x, y]: StationPoint, on: number): BeltEnd =>
    on ? [x, y, on] : [x, y];
  const resting = () =>
    pointer ? JSON.stringify([cell(pointer), tool, turns, level]) : "";
  /** What a press at the pointer would do. */
  function hovered(now: Place, layout: FactoryLayout): BuildEdit | undefined {
    if (!pointer) return undefined;
    // Beside the room it only means something while a belt is drawn.
    if (!pressed && (!inBox(now.room, ...pointer) || put === resting()))
      return undefined;
    const at = lineAt(now, pointer);
    const [x, y] = cell(at);
    if (tool === "job") return;
    if (tool === "unmount") return { do: tool, x, y };
    if (isOverhead(tool)) return { do: tool, x, y, turns };
    if (tool === "take")
      return pieceAt(layout, x, y) ? { do: "take", x, y, level } : undefined;
    if (tool === "belt")
      return {
        do: "belt",
        from: pressed
          ? beltEnd(cell(lineAt(now, pressed.at)), pressed.level)
          : beltEnd([x, y], level),
        to: beltEnd([x, y], level),
      };
    if (tool === "ramp" || tool === "splitter" || tool === "merger")
      return { do: tool, x, y, level, turns };
    if (tool === "tank") {
      const [tx, ty] = snapTank(layout, at);
      return { do: tool, x: tx, y: ty };
    }
    const [fx, fy] = snapFixture(tool, turns, at, layout.bounds);
    return { do: tool, x: fx, y: fy, turns };
  }
  type Look = {
    draft?: BuildDraft;
    /** What the plan leaves unjoined. */
    loose?: string;
    hover?: BuildEdit;
    problem?: string;
    plan?: LinePlan;
  };
  let look: Look = {};
  let lookKey = "";
  /** Only rule out impossible footprints from here. Inside the hold the full
   * placement check includes doors, other equipment and the approach. */
  function tooBig() {
    if (!isMachineKind(tool)) return;
    const { facility, size } = BUILD_MACHINES[tool];
    const { widthM, depthM } = machineLayout(facility, size);
    const fits = rooms.some(({ x0, x1, y0, y1 }) => {
      const w = x1 - x0,
        h = y1 - y0;
      return (w >= widthM && h >= depthM) || (w >= depthM && h >= widthM);
    });
    if (!fits) {
      const where = ship?.doc.station
        ? "Expand at Build Control."
        : "Refit at the Ship Hall.";
      return `No hold fits ${widthM} × ${depthM} m. ${where}`;
    }
  }
  function locked() {
    if (!isMachineKind(tool)) return;
    const { plan, size } = BUILD_MACHINES[tool];
    if (size === "sm") return;
    const [row] = db.ownHullPlans.iter();
    if (
      !canUseHullPlanSize({
        targetSizeClass: plan,
        highestPlan: normalizeHighestPlan(row?.highestPlan),
        canUseAboveS: !!row?.canUseAboveS,
      }).ok
    )
      return `Unlock hull plan ${plan} at the Ship Hall to build this machine.`;
  }
  function planned(now: Place): Look {
    // Belts are planned by the cell, so a small move asks for no new route.
    const lock = locked();
    const whole = !isDeckFixture(tool);
    const at = pointer && lineAt(now, pointer);
    const key = JSON.stringify([
      placeKey,
      lock,
      edits,
      at && (whole ? cell(at) : at),
      pointer && inBox(now.room, ...pointer),
      pressed,
      put,
      tool,
      turns,
      level,
    ]);
    if (key === lookKey) return look;
    lookKey = key;
    const { site } = now;
    let draft = site.draft(edits);
    if (draft.problem && edits.length) {
      // What stands in the room has changed under the plan.
      refused = draft.problem;
      edits = [];
      draft = site.draft(edits);
    }
    const hover = hovered(now, draft.layout);
    const next = hover && site.draft([...edits, hover]);
    if (next?.back.some((id) => now.kept.includes(id)))
      next.problem ??= ONLY_OWNER_DISMANTLES;
    const good = next && !next.problem && !lock ? next : draft;
    const gone = only(site.layout, new Set(good.removed));
    const wrong = hover && (lock || next?.problem) ? alone(hover) : {};
    look = {
      draft,
      loose: edits.length ? looseText(draft) : undefined,
      hover,
      problem: lock ?? next?.problem,
      plan: {
        deckId: now.deckId,
        x: site.at[0],
        y: site.at[1],
        room: now.room,
        level: levelNow(),
        closed: site.taken,
        add: only(
          good.layout,
          new Set([...good.added.map(({ id }) => id), ...good.changed]),
        ),
        not: {
          ...gone,
          overhead: [...(gone.overhead ?? []), ...(wrong.overhead ?? [])],
          pieces: [...gone.pieces, ...(wrong.pieces ?? [])],
          machines: [...gone.machines, ...(wrong.machines ?? [])],
          stores: [...gone.stores, ...(wrong.stores ?? [])],
        },
        hosts: [...site.layout.machines, ...good.layout.machines],
      },
    };
    return look;
  }
  let stopsKey = "";
  let stopped: ReturnType<BuildSite["stops"]>;
  /** What stops one more of the chosen machine anywhere in this room. */
  function stops({ site, standing }: Place) {
    if (!isMachineKind(tool)) return undefined;
    const key = JSON.stringify([standing, edits, tool]);
    if (key !== stopsKey) {
      stopsKey = key;
      stopped = site.stops(tool, edits);
    }
    return stopped;
  }
  /** Power and cooling left with the plan in place. */
  function leftText({ site }: Place, layout: FactoryLayout) {
    const left = site.left(layout);
    if (!left) return "";
    const [power, heat] = [left.powerKw, left.heatKw].map((kw) =>
      Math.max(0, Math.floor(kw)).toLocaleString("en-US"),
    );
    return `Left for machines: ${power} kW of power and ${heat} kW of cooling.`;
  }
  let shown: LinePlan | undefined;
  let shownBy: BuildLineRenderer | undefined;
  function show(plan: LinePlan | undefined) {
    const renderer = host.renderer();
    if (plan === shown && renderer === shownBy) return;
    if (shownBy && shownBy !== renderer) shownBy.planLine(undefined);
    renderer?.planLine(plan);
    shown = plan;
    shownBy = renderer;
  }
  function change(next: () => void) {
    if (pending || disposed) return;
    refused = built = "";
    next();
    invalidate();
  }
  async function build() {
    const now = here();
    const [state] = [...db.ownInventoryState.iter()];
    if (typeof now === "string" || !state || pending || !edits.length) return;
    // One acknowledgement for the whole accepted run, however many
    // cells, turns or levels the hand crossed.
    const joint = edits.find((e) => e.do === "splitter" || e.do === "merger");
    const cue = joint
      ? joint.do === "splitter"
        ? "gate"
        : "merge"
      : edits.some((e) => e.do === "belt" || e.do === "ramp")
        ? "snap"
        : undefined;
    if (cue) gameAudio.prepare(cue);
    pending = true;
    refused = "";
    invalidate();
    try {
      await reducers.buildFactoryLine({
        roomId: now.room.id,
        editsJson: JSON.stringify(edits),
        seenJson: now.seenJson,
        expectedRevision: state.revision,
        operationId: createOperationId(),
      });
      const { added } = now.site.draft(edits);
      built = added.length
        ? `Built: ${piecesText(added.map(({ kind }) => kind))}`
        : "Taken away";
      edits = [];
      if (cue && !disposed && connection.isActive) gameAudio.play(cue, 0.52);
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error);
    } finally {
      pending = false;
      if (!disposed) invalidate();
    }
  }
  const laying = () => !!pressed && tool === "belt";
  const nextLevel = () => (level = (level + 1) % BUILD_LEVELS);
  let selectedCrane = "",
    editing = "",
    from = "",
    to = "",
    keep = 0,
    on = true;
  let routeKey = "",
    routePlan: LinePlan | undefined;
  function jobPanel(
    now: Place,
    base: Pick<
      BuildLineState,
      | "pending"
      | "laying"
      | "level"
      | "turn"
      | "clear"
      | "build"
      | "choose"
      | "selected"
      | "tools"
    >,
  ): BuildLineState {
    const line = [...db.visibleFactoryLines.iter()].find(
      (l) =>
        l.instanceId === now.instanceId &&
        l.deckId === now.deckId &&
        l.x === now.site.at[0] &&
        l.y === now.site.at[1],
    );
    const cranes = cranesOf(now.site.layout),
      crane = cranes.find((c) => c.id === selectedCrane) ?? cranes[0];
    const row = readCranes(line?.cranesJson).find((r) => r.id === crane?.id);
    const key = JSON.stringify([line?.id, crane?.id, row?.job, row?.on]);
    if (key !== editing) {
      editing = key;
      from = row?.job?.from ?? "";
      to = row?.job?.to ?? "";
      keep = row?.job?.keep ?? 0;
      on = row?.on ?? true;
    }
    const crates =
      ship && line && crane
        ? shipCargoRows(connection, line.instanceId, line.deckId).flatMap(
            (c) => {
              if (!standsOnCargoGrid(ship!.doc, 0, c)) return [];
              const [b] = cargoBoxes(ship!.doc, [{ ...c, baseZM: 0 }]);
              if (!b) return [];
              const at: StationPoint = [
                (b.x0 + b.x1) / 2 - line.x,
                (b.y0 + b.y1) / 2 - line.y,
              ];
              if (!craneReaches(crane, at)) return [];
              const spec = cargoContainerSpec(c.sizeClass)!;
              const automatic =
                !c.label ||
                c.label === spec.displayName ||
                (c.label.startsWith(spec.displayName + " ") &&
                  /^\d+$/.test(c.label.slice(spec.displayName.length + 1)));
              const label = automatic
                ? nameText(spec.displayName) +
                  " · " +
                  c.x +
                  ", " +
                  c.y +
                  (c.baseZM ? " · " + c.baseZM + " m" : "")
                : nameText(c.label);
              return [
                {
                  value: c.id,
                  label,
                  spot: {
                    at,
                    width: b.x1 - b.x0,
                    depth: b.y1 - b.y0,
                    height: c.baseZM + spec.heightM,
                  },
                },
              ];
            },
          )
        : [];
    const stock = [...db.ownBuildingMetal.iter()].find(
      (c) => c.containerId === from,
    );
    const goods: Bill = stock ? JSON.parse(stock.goodsJson) : {};
    const floor: FloorState | undefined = line?.stateJson
      ? JSON.parse(line.stateJson)
      : undefined;
    const ports = machineEnds(now.site.layout).flatMap((p) => {
      if (!crane || !craneReaches(crane, p.at)) return [];
      const plant = floor?.plants[p.lane];
      const inputs = plant && recipeOf(sharedCatalog(), plant)?.inputs;
      const accepts =
        !!inputs &&
        !floor?.broken?.includes(p.machine.id) &&
        (!stock || Object.keys(goods).some((id) => inputs[id]));
      const name =
        nameText(machineName(p.machine.facility, p.machine.size)) +
        " " +
        (p.index + 1);
      return [
        {
          value: p.id,
          label: name + " · input " + (p.port + 1),
          name,
          accepts,
          spot: { at: p.at, width: 0.6, depth: 0.6, height: 0.65 },
        },
      ];
    });
    const targets = [
      ...crates.filter((c) => c.value !== from),
      ...ports.filter(
        (p) => p.accepts || (p.value === row?.job?.to && from === row.job.from),
      ),
    ];
    const source = crates.find((c) => c.value === from),
      target = targets.find((c) => c.value === to);
    const route = crane && { crane, from: source?.spot, to: target?.spot };
    const stamp = JSON.stringify([line?.id, now.site.at, route]);
    if (routeKey !== stamp) {
      routeKey = stamp;
      const blank = only(now.site.layout, new Set());
      routePlan = route
        ? {
            deckId: now.deckId,
            x: now.site.at[0],
            y: now.site.at[1],
            room: now.room,
            add: blank,
            not: blank,
            route,
          }
        : undefined;
    }
    show(routePlan);
    const blocked = edits.length
      ? "Finish the build plan first"
      : !crane
        ? "Build a crane first"
        : !line?.mayOrder
          ? "Only the owner may order a crane"
          : !crates.length
            ? "No cargo grid containers within reach"
            : "";
    const pickup =
      crates.find((c) => c.value === row?.job?.from)?.label ?? "pickup";
    const destination =
      crates.find((c) => c.value === row?.job?.to)?.label ??
      ports.find((p) => p.value === row?.job?.to)?.name ??
      "destination";
    const status =
      refused ||
      blocked ||
      (row?.note === "Destination full"
        ? destination + " is full"
        : row?.note === "Waiting for goods above the amount to keep"
          ? actionText("Waiting for goods at", pickup)
          : row?.note === "Input full or waiting for a matching order"
            ? destination + " needs space or an order"
            : row?.note ||
              (!row
                ? !source
                  ? "Choose a pickup and destination"
                  : !target
                    ? "Choose a destination"
                    : "Ready to start"
                : row.run.stage === "carry"
                  ? actionText("Carrying goods to", destination)
                  : row.run.stage === "fetch"
                    ? actionText("Picking up from", pickup)
                    : row.run.stage === "back"
                      ? "Raising the hook"
                      : "Ready"));
    const changed =
      !row?.job ||
      row.job.from !== from ||
      row.job.to !== to ||
      row.job.keep !== keep;
    const canPause = !!row && !changed;
    const canApply = on
      ? !!source && !!target && (changed || !row?.on)
      : canPause && !!row?.on;
    const send = async () => {
      const [state] = db.ownInventoryState.iter();
      if (
        !state ||
        !canApply ||
        !line ||
        !crane ||
        pending ||
        edits.length ||
        !line.mayOrder
      )
        return;
      pending = true;
      try {
        await reducers.setFactoryCrane({
          lineId: line.id,
          craneId: crane.id,
          fromId: from,
          toId: to,
          keep,
          on,
          goods: "",
          seenJson: line.layoutJson,
          expectedRevision: state.revision,
          operationId: createOperationId(),
        });
        editing = "";
      } catch (e) {
        refused = e instanceof Error ? e.message : String(e);
      } finally {
        pending = false;
        if (!disposed) invalidate();
      }
    };
    return {
      ...base,
      order: {
        crane: {
          value: crane?.id ?? "",
          options: cranes.map((c, i) => ({
            value: c.id,
            label: nameText(
              (c.kind === "bridge" ? "Bridge crane" : "Jib crane") +
                " " +
                (i + 1),
            ),
          })),
          change: (id) =>
            change(() => {
              selectedCrane = id;
            }),
        },
        from: {
          value: source?.value ?? "",
          options: crates,
          change: (id) =>
            change(() => {
              from = id;
              to = "";
              on = true;
            }),
        },
        to: {
          value: target?.value ?? "",
          options: targets,
          change: (id) =>
            change(() => {
              to = id;
              on = true;
            }),
        },
        keep,
        setKeep: (n) =>
          change(() => {
            keep = n;
            on = true;
          }),
        on,
        setOn: (v) =>
          change(() => {
            on = v;
          }),
        canPause,
        disabled: !!blocked,
        canApply,
        apply: () => void send(),
      },
      status,
      tone:
        refused || blocked || (row?.note && row.on)
          ? "problem"
          : row?.on
            ? "ok"
            : "idle",
      price: "",
      metal: "",
      note: "",
      planned: false,
      canBuild: false,
      plan: "",
    };
  }
  function state(): BuildLineState {
    const now = here();
    const base = {
      tools: allTools,
      selected: tool,
      choose: (id: string) => change(() => (tool = id as Tool)),
      pending,
      laying,
      level: {
        name: `Level ${level + 1} of ${BUILD_LEVELS}`,
        short: `Level ${level + 1}`,
        text: LEVELS[level]!,
        next: () => change(nextLevel),
      },
      turn: () => change(() => (turns = ((turns + 1) % 4) as Heading)),
      clear: () => change(() => (edits = [])),
      build: () => void build(),
    };
    if (typeof now === "string") {
      show(undefined);
      return {
        ...base,
        note: "",
        status: now,
        tone: "idle",
        price: "",
        metal: "",
        planned: false,
        plan: "",
        canBuild: false,
      };
    }
    if (tool === "job") return jobPanel(now, base);
    const { draft, loose, hover, problem, plan } = planned(now);
    show(plan);
    const { added, removed } = draft!;
    const price = priceOf(
      draft!,
      now.paid,
      carriedStacks(db),
      addBills(
        [...db.ownBuildingMetal.iter()]
          .filter((c) => c.deckId === now.deckId && inBox(now.room, c.x, c.y))
          .map((c) => JSON.parse(c.goodsJson) as Bill),
      ),
    );
    const less = `akes ${removed.length} ${removed.length === 1 ? "piece" : "pieces"} away`;
    const wants = added.length
      ? `Fits: ${piecesText(added.map(({ kind }) => kind))}${removed.length ? ", t" + less : ""}`
      : "T" + less;
    const stop = stops(now);
    // Power and cooling stop it everywhere; a full room only while nothing is planned.
    const stopText =
      (!edits.length || hover) &&
      (locked() ??
        (stop && (!edits.length || stop.what === "ship")
          ? stop.text
          : undefined));
    const said: Pick<BuildLineState, "status" | "tone"> = refused
      ? { status: refused, tone: "problem" }
      : built && !hover && !edits.length
        ? { status: built, tone: "ok" }
        : stopText
          ? { status: stopText, tone: "problem" }
          : hover && problem
            ? { status: problem, tone: "problem" }
            : !edits.length
              ? {
                  status:
                    tool === "take"
                      ? "Choose a piece to take away"
                      : hover
                        ? "It fits here"
                        : "Choose a place on the grid",
                  tone: hover && tool !== "take" ? "ok" : "idle",
                }
              : price.missing
                ? { status: `You need ${price.missing} more`, tone: "problem" }
                : loose
                  ? { status: loose, tone: "idle" }
                  : { status: wants + powerText(added), tone: "ok" };
    return {
      ...base,
      ...said,
      note:
        (isMachineKind(tool) && leftText(now, draft!.layout)) ||
        (fits.get(now.room.id) ?? ""),
      price: price.text,
      metal: price.metal,
      short: !!price.missing,
      planned: edits.length > 0,
      plan: JSON.stringify([now.room.id, now.seenJson, edits]),
      canBuild: edits.length > 0 && !price.missing && !refused,
    };
  }

  // --------------------------------------------------------------- the hand
  let last: { clientX: number; clientY: number } | undefined;
  const lost = () => {
    const id = pressed?.id;
    pressed = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
  };
  /** Put the pointer on the floor of the ship, or on the belts of the level. */
  function aim(e: { clientX: number; clientY: number }): boolean {
    last = { clientX: e.clientX, clientY: e.clientY };
    const ray = host.renderer()?.cargoRay(e.clientX, e.clientY);
    const height = levelNow() && surfaceM(levelNow());
    const at =
      ray && ray.direction[2] < 0
        ? furnishingPlanePoint(ray, ray.floor + height)
        : undefined;
    pointer =
      at && ship ? prefabToShipMetres(ship.doc)([at[0], at[1]]) : undefined;
    return !!pointer;
  }
  const stop = (e: Event) => {
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  const down = (e: PointerEvent) => {
    if (
      tool === "job" ||
      e.button !== 0 ||
      pressed ||
      host.blocked() ||
      pending ||
      !aim(e)
    )
      return;
    stop(e);
    pressed = { id: e.pointerId, at: pointer!, level };
    canvas.focus({ preventScroll: true });
    holdPointer(canvas, e.pointerId);
    change(() => {});
  };
  /** The pointer has gone on, so its next place counts again, even that one. */
  const moved = () => {
    if (put !== resting()) put = "";
  };
  const move = (e: PointerEvent) => {
    if (pressed) {
      if (pressed.id !== e.pointerId) return;
      e.stopImmediatePropagation();
    } else if (e.buttons || host.blocked()) {
      // The camera turns, or the pointer is over a panel.
      if (!pointer) return;
      pointer = undefined;
      moved();
      invalidate();
      return;
    }
    aim(e);
    moved();
    invalidate();
  };
  const up = (e: PointerEvent) => {
    if (pressed?.id !== e.pointerId) return;
    stop(e);
    const now = e.type === "pointerup" && aim(e) ? here() : "";
    if (typeof now !== "string") {
      const { hover, problem } = planned(now);
      if (problem) refused = "";
      else if (edits.length >= MAX_BUILD_EDITS)
        refused = "Build this part first";
      else if (hover) {
        edits = [...edits, hover];
        put = resting();
      }
    }
    lost();
    // A finger leaves nothing behind that could be placed.
    if (e.pointerType === "touch") pointer = undefined;
    invalidate();
  };
  const leave = () => {
    if (pressed || !pointer) return;
    pointer = undefined;
    invalidate();
  };
  let before: Tool = "belt";
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || pending) return;
    if (e.code === "KeyR")
      change(() => (turns = ((turns + (e.shiftKey ? 3 : 1)) % 4) as Heading));
    else if (e.code === "KeyF")
      change(() => {
        nextLevel();
        // The same place on the screen lies elsewhere on another level.
        if (pointer && last) aim(last);
      });
    else if (e.code === "KeyX")
      change(() => {
        if (tool !== "take") [before, tool] = [tool, "take"];
        else tool = before;
      });
    else return;
    stop(e);
  };
  // Asked for only while the window is open: the server looks into every crate.
  const metal = connection
    .subscriptionBuilder()
    .onApplied(() => {
      if (disposed) metal.unsubscribe();
      else invalidate();
    })
    .subscribe([tables.ownBuildingMetal]);
  db.ownBuildingMetal.onInsert(invalidate);
  db.ownBuildingMetal.onUpdate(invalidate);
  db.ownBuildingMetal.onDelete(invalidate);
  canvas.addEventListener("pointerdown", down, true);
  canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerup", up, true);
  canvas.addEventListener("pointercancel", up, true);
  canvas.addEventListener("pointerleave", leave);
  window.addEventListener("blur", lost);
  window.addEventListener("keydown", key, true);
  return {
    display: createBuildLineView(state, close),
    dispose() {
      disposed = true;
      if (metal.isActive()) metal.unsubscribe();
      db.ownBuildingMetal.removeOnInsert(invalidate);
      db.ownBuildingMetal.removeOnUpdate(invalidate);
      db.ownBuildingMetal.removeOnDelete(invalidate);
      lost();
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move, true);
      canvas.removeEventListener("pointerup", up, true);
      canvas.removeEventListener("pointercancel", up, true);
      canvas.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", lost);
      window.removeEventListener("keydown", key, true);
      shownBy?.planLine(undefined);
    },
  };
}
