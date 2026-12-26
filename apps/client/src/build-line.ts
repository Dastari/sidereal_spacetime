/**
 * The build view (#699): a player lays belts, crates and a smelter on the metre
 * grid of a cargo room. The rules are those of the server, which checks the whole
 * plan again and takes the price. Nothing changes until it has answered.
 */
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

type Tool = BuildKind | "take";
const goodsName = (id: string, n: number) => {
  const name = (inventoryDefinition(id)?.name ?? id).toLowerCase();
  return n === 1 || / ore$/.test(name) ? name : name + "s";
};
const goodsText = (bill: Bill) =>
  Object.entries(bill)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => `${n} ${goodsName(id, n)}`)
    .join(" and ");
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
    id: "smelter",
    name: machineName(
      BUILD_MACHINES.smelter.facility,
      BUILD_MACHINES.smelter.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.smelter.facility],
    text: shortPrice(BUILD_PRICES.smelter),
    icon: "smelter",
  },
  {
    id: "press",
    name: machineName(BUILD_MACHINES.press.facility, BUILD_MACHINES.press.size),
    short: FACILITY_NAMES[BUILD_MACHINES.press.facility],
    text: shortPrice(BUILD_PRICES.press),
    icon: "hammer",
  },
  {
    id: "refinery",
    name: machineName(
      BUILD_MACHINES.refinery.facility,
      BUILD_MACHINES.refinery.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.refinery.facility],
    text: shortPrice(BUILD_PRICES.refinery),
    icon: "flask",
  },
  {
    id: "mediumRefinery",
    name: machineName(
      BUILD_MACHINES.mediumRefinery.facility,
      BUILD_MACHINES.mediumRefinery.size,
    ),
    short: "Medium refinery",
    text: shortPrice(BUILD_PRICES.mediumRefinery),
    icon: "flask",
  },
  {
    id: "tank",
    name: "Liquid tank",
    short: "Tank",
    text: goodsText(BUILD_PRICES.tank),
    icon: "droplet",
  },
  {
    id: "polymer",
    name: machineName(
      BUILD_MACHINES.polymer.facility,
      BUILD_MACHINES.polymer.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.polymer.facility],
    text: shortPrice(BUILD_PRICES.polymer),
    icon: "layers",
  },
  {
    id: "fabricator",
    name: machineName(
      BUILD_MACHINES.fabricator.facility,
      BUILD_MACHINES.fabricator.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.fabricator.facility],
    text: shortPrice(BUILD_PRICES.fabricator),
    icon: "fabricator",
  },
  ...(["moduleFabricator", "heavyFabricator"] as const).map(
    (id): BuildTool => ({
      id,
      name: machineName(BUILD_MACHINES[id].facility, BUILD_MACHINES[id].size),
      short: FACILITY_NAMES[BUILD_MACHINES[id].facility],
      text: shortPrice(BUILD_PRICES[id]),
      icon: "fabricator",
    }),
  ),
  {
    id: "composite",
    name: machineName(
      BUILD_MACHINES.composite.facility,
      BUILD_MACHINES.composite.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.composite.facility],
    text: shortPrice(BUILD_PRICES.composite),
    icon: "layers",
  },
  {
    id: "vat",
    name: machineName(BUILD_MACHINES.vat.facility, BUILD_MACHINES.vat.size),
    short: FACILITY_NAMES[BUILD_MACHINES.vat.facility],
    text: shortPrice(BUILD_PRICES.vat),
    icon: "flask",
  },
  {
    id: "recycler",
    name: machineName(
      BUILD_MACHINES.recycler.facility,
      BUILD_MACHINES.recycler.size,
    ),
    short: FACILITY_NAMES[BUILD_MACHINES.recycler.facility],
    text: shortPrice(BUILD_PRICES.recycler),
    icon: "recycle",
  },
  {
    id: "take",
    name: "Take away",
    text: "Gives its materials back",
    icon: "trash",
  },
];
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

const pieceNames: Record<BuildKind, readonly [string, string]> = {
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
  mediumRefinery: ["a medium refinery", "medium refineries"],
  tank: ["a liquid tank", "liquid tanks"],
};
/** `3 belts, a crate and a smelter` */
export function piecesText(kinds: readonly BuildKind[]) {
  const parts = BUILD_KINDS.flatMap((kind) => {
    const n = kinds.filter((k) => k === kind).length;
    const [one, many] = pieceNames[kind];
    return n ? [n === 1 ? one : `${n} ${many}`] : [];
  });
  const last = parts.pop() ?? "";
  return parts.length ? `${parts.join(", ")} and ${last}` : last;
}
/** What new machines draw from the ship while they work. */
const powerText = (added: BuildDraft["added"]) => {
  const kw = added.reduce((sum, { kind }) => {
    const machine = BUILD_MACHINES[kind as keyof typeof BUILD_MACHINES];
    return sum + (machine ? machineNumbers(machine.facility).powerKw : 0);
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
  tanks: layout.tanks?.filter(({ id }) => ids.has(id)),
  pieces: layout.pieces.filter(({ id }) => ids.has(id)),
  machines: layout.machines.filter(({ id }) => ids.has(id)),
  stores: layout.stores.filter(({ id }) => ids.has(id)),
});
/** A piece by itself, for a place where it cannot be. */
function alone(edit: BuildEdit): Partial<FactoryLayout> {
  if (edit.do === "take" || edit.do === "tank") return {};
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
    : "No metal here. Place a crate in this hold, then load metal into it at the Freight exchange.";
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
    room: BuildRoom;
    deckId: string;
    site: BuildSite;
    seenJson: string;
    paid: Record<string, Bill>;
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
    if (!room) return "Go into a cargo room to build a line";
    const lines = [...db.visibleFactoryLines.iter()]
      .filter((row) => row.deckId === deckId)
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
      place?.room.id === room.id &&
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
      room,
      deckId,
      site,
      seenJson: mine?.row.layoutJson ?? "",
      paid: JSON.parse(mine?.row.paidJson ?? "{}"),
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
    t === "crate" || t === "tank" || Object.hasOwn(BUILD_MACHINES, t);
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
  function planned(now: Place): Look {
    // Belts are planned by the cell, so a small move asks for no new route.
    const whole = !isDeckFixture(tool);
    const at = pointer && lineAt(now, pointer);
    const key = JSON.stringify([
      placeKey,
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
    const good = next && !next.problem ? next : draft;
    const gone = only(site.layout, new Set(good.removed));
    const wrong = hover && next?.problem ? alone(hover) : {};
    look = {
      draft,
      loose: edits.length ? looseText(draft) : undefined,
      hover,
      problem: next?.problem,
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
    refused = "";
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
  function state(): BuildLineState {
    const now = here();
    const base = {
      tools: TOOLS,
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
      stop && (!edits.length || (stop.what === "ship" && hover))
        ? stop.text
        : undefined;
    const said: Pick<BuildLineState, "status" | "tone"> = refused
      ? { status: refused, tone: "problem" }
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
    if (e.button !== 0 || pressed || host.blocked() || pending || !aim(e))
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
