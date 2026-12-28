import { plannedControls, SMALL_CORE } from "./controls";
import type {
  DesignerBox,
  DesignerPart,
  DesignerPartGroup,
  DesignerPlan,
  DesignerPriceLine,
  DesignerWorldProps,
  PlanProjection,
  ShipDesignerProps,
} from "@sidereal/canvas-ui/vessel-designer";
import {
  nameText,
  type ChangeItem,
  type PropertyGroup,
} from "@sidereal/canvas-ui/kit";
import {
  CABIN_FURNITURE,
  type CabinPiece,
} from "@sidereal/content/cabin-furniture";
import { cabinIcon, shipPartIcon } from "@sidereal/content/item-models";
import {
  prefabBounds,
  prefabStats,
  volumeGeometry,
  type PrefabComponentSpec,
  type PrefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  isSidePart,
  mountTileRequired,
} from "@sidereal/content/ship-mount-tiles";
import { STRUCTURE_MATERIALS } from "@sidereal/content/ship-materials";
import { bridgeStamp, bridgeStampId } from "@sidereal/content/ship-starts";
import {
  roomStampEstimate,
  SHIP_LOCK_STAMPS,
  SHIP_ROOM_STAMPS,
  type ShipRoomStamp,
} from "@sidereal/content/ship-room-stamps";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  G,
  insideOutline,
  placedTilePolygon,
  placedTileSize,
  type ShapeTilePlacement,
} from "@sidereal/content/construction-grammar";
import { interiorArtQuarterTurns } from "@sidereal/content/ship-furniture";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  shipLeftovers,
  type ShipContents,
} from "@sidereal/sim/ship-build-contents";
import { jumpPartHullProblem } from "@sidereal/sim/ship-build-check";
import { connectionChannels } from "@sidereal/sim/ship-connections";
import type { ShipQuote } from "@sidereal/sim/ship-build-quote";
import { pieceMaterialBill } from "@sidereal/sim/ship-build-queue";
import { shipOrder, type ShipOrder } from "@sidereal/sim/ship-order";
import { NOSE_X } from "@sidereal/content/prefabs/snub-fighters";
import {
  fighterModuleLabel,
  fighterSlotLabel,
} from "@sidereal/sim/fighter-modules";
import { shipLookOf } from "@sidereal/sim/ship-look";
import type { ShieldStrength } from "@sidereal/sim/shield-endurance";
import type { PlannedShield } from "@sidereal/sim/ship-outer-area";
import type { VesselPlan } from "@sidereal/sim/vessel-plan";
import {
  hullTileArea,
  PLAYER_HULL_SHAPES,
  roomOnTile,
  vesselPieces,
  type VesselPiece,
} from "@sidereal/sim/vessel-edit";
import { designLinesCost, UNDER_FLOOR } from "@sidereal/sim/vessel-lines";
import { wallDifferences } from "@sidereal/sim/vessel-walls";
import {
  hasFloorFor,
  HULL_ADD_TOOL,
  HULL_REMOVE_TOOL,
  hullShapeFromTool,
  hullShapeToolId,
  isHullAddTool,
  isHullTool,
  isRoomTool,
  isWallTool,
  WALL_TOOLS,
  type WallTool,
  pieceHeight,
  roomStampToolId,
  type ShipDesign,
} from "./design";
import { oneMore, shieldPerM2, stormTime } from "../ship-shield-words";
import { lookLine } from "./look-view";

export const credits = (n: number) => `${n.toLocaleString("en-US")} cr`;
export interface PartOffer {
  /** What the next one costs now. */
  readonly price: number;
  readonly left: number;
  /** That many of them wait for this player already, and cost nothing. */
  readonly own?: number;
  /** Where it is sold cheapest: "Power and cooling". */
  readonly shop?: string;
  /** When a ship brings more: "in 2 h 10 min". */
  readonly again?: string;
}
export interface ShipShop {
  /** A part in the shops of this station; undefined when nobody sells it. */
  readonly part: (componentId: string) => PartOffer | undefined;
  /** Undefined when the shops do not have the material for it. */
  readonly furniture: (id: string) => number | undefined;
  /** Undefined when the shops do not have the material or parts for this room stamp. */
  readonly room?: (stampId: string) => number | undefined;
}
/** For somebody who builds without money. */
const FREE: ShipShop = {
  part: () => ({ price: 0, left: Infinity }),
  furniture: () => 0,
  room: () => 0,
};

/** Pieces of prisons and hospitals are not for a small ship. */
const NOT_ABOARD =
  /^cabin\.(cell|desk\.custody|table\.operating|stretcher|scanner)/;
const furniture = ({ id }: CabinPiece) => !NOT_ABOARD.test(id);

/** A sentence about pieces, with their names as the game writes names. */
const said = (design: ShipDesign, text: string, ...more: string[]) =>
  [...new Set([...design.pieces.map((p) => p.name), ...more])]
    // The longest first: "Chair" is a part of "Pilot chair".
    .sort((a, b) => b.length - a.length)
    .reduce((line, name) => line.replaceAll(name, nameText(name)), text);

const tiles = ([w, d]: readonly [number, number]) =>
  `${w} × ${d} ${w * d === 1 ? "tile" : "tiles"}`;
const metres = (texels: number) => (texels / 16).toFixed(1);

const SHORT_MATERIAL: Readonly<Record<string, string>> = {
  "iron-ingot": "iron",
  "copper-ingot": "copper",
  "nickel-ingot": "nickel",
  "glass-pane": "glass",
  "polymer-resin": "polymer",
  "alloy-sheet": "alloy",
  "metal-frame": "frame",
};

/** Compact material cost label for the parts shelf in queue mode (no credits). */
export function materialCostLabel(
  bill: Readonly<Record<string, number>>,
): string {
  const entries = Object.entries(bill)
    .filter(([, q]) => q > 0)
    .sort(([, a], [, b]) => b - a);
  if (!entries.length) return "";
  if (entries.length <= 2) {
    return entries
      .map(([id, q]) => `${q} ${SHORT_MATERIAL[id] ?? id}`)
      .join(", ");
  }
  const total = entries.reduce((sum, [, q]) => sum + q, 0);
  return `${total} kg material`;
}

/** Plain-words summary of materials returned when a piece is removed (100% back). */
export function returnedMaterialText(
  bill: Readonly<Record<string, number>>,
): string {
  const entries = Object.entries(bill)
    .filter(([, q]) => q > 0)
    .sort(([, a], [, b]) => b - a);
  if (!entries.length) return "No material";
  return entries
    .map(([id, qty]) => {
      let base: string;
      try {
        base = inventoryDefinition(id).name.toLowerCase();
      } catch {
        base = id;
      }
      const plural =
        qty === 1 || base.endsWith("s") || base.endsWith("resin")
          ? base
          : `${base}s`;
      return `${qty.toLocaleString("en-US")} ${plural}`;
    })
    .join(", ");
}

/** A new ship also gets its bridge and an airlock, and those come first (#1491). */
const roomsFor = ({
  original,
  profile,
}: ShipDesign): readonly ShipRoomStamp[] => {
  if (!profile.kinds.length)
    return SHIP_ROOM_STAMPS.filter(
      (r) => !r.mounts.length && !r.fixtures.length,
    );
  const bridge = profile.unbuilt && bridgeStamp(bridgeStampId(original.id));
  return profile.unbuilt
    ? [...(bridge ? [bridge] : []), ...SHIP_LOCK_STAMPS, ...SHIP_ROOM_STAMPS]
    : SHIP_ROOM_STAMPS;
};
const noRoomFor = ({ ship }: ShipDesign, { bow, lock }: ShipRoomStamp) =>
  bow
    ? {
        off: ship.rooms.some((r) => G.roomTypes[r.type].control)
          ? "The ship has it already"
          : "The bow has to be free and as it was",
      }
    : lock
      ? { off: "Needs a free straight side of the hull" }
      : { off: "Add free hull tiles first", first: HULL_ADD_TOOL };

const WALL_SIZES: Readonly<Record<WallTool, string>> = {
  "__wall-door__": "1 or 2 m",
  "__wall-open__": "Whole or 1 m",
  "__wall-wall__": "With a door",
};
/** What the wall tool in the hand does, and what R changes. */
const WALL_HINTS: Readonly<Record<WallTool, readonly [string, string]>> = {
  "__wall-door__": [
    "Click a wall between two rooms (R makes the door 2 m wide)",
    "Click a wall between two rooms (R makes the door 1 m wide)",
  ],
  "__wall-open__": [
    "Click a wall between two rooms to take all of it out (R for 1 m)",
    "Click one metre of a wall between two rooms (R for all of it)",
  ],
  "__wall-wall__": [
    "Click a door to close it, or into a room to part it (R turns)",
    "Click a door to close it, or into a room to part it (R turns)",
  ],
};

/** The walls and doors that were changed one by one, with the rooms at them (#1494). A room brings
 * its own door along, which needs no line. */
function wallLines({ original, ship, catalog }: ShipDesign): ChangeItem[] {
  return wallDifferences(original, ship).flatMap(({ a, b, to }) => {
    const edge = ship.edges.find(
        (e) => e.a.join() === a.join() && e.b.join() === b.join(),
      ),
      other = a[1] === b[1] ? [a[0], a[1] - 1] : [a[0] - 1, a[1]],
      rooms = [other, a].map(([x, y]) => roomOnTile(ship, catalog, x!, y!));
    if (!rooms[0] || !rooms[1] || edge?.id.includes("-d-")) return [];
    const between = rooms.map((r) => nameText(r!.label)).join(" · ");
    const metres = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    return [
      {
        id: `wall-${a}-${b}`,
        group: to === "open" ? "Comes out" : "Goes in",
        label: `${to === "door" ? "DOOR" : "WALL"}, ${metres} m`,
        ...(to === "open"
          ? { before: between, after: "All material back" }
          : { after: between }),
      },
    ];
  });
}

export interface QueueShelf {
  ownPart(partItemId: string): number;
  aboard?(partItemId: string): string | undefined;
}
function queuePartPrice(
  design: ShipDesign,
  id: string,
  shelf: QueueShelf,
  taken = 0,
) {
  const itemId = shipPartItemId(id);
  if (shelf.ownPart(itemId) > taken) return "Yours";
  const ship = shelf.aboard?.(itemId);
  if (ship) return "Aboard " + nameText(ship);
  const bill = pieceMaterialBill("part", id, design.catalog);
  // The row already names the finished part that the drones need to install.
  return bill[shipPartItemId(id)] ? "Need 1 part" : materialCostLabel(bill);
}

/** Everything one can take, with its price (or material in queue mode) and why it cannot be had. */
export function shelfGroups(
  design: ShipDesign,
  /** Left out: every part there is, without a price. */
  shop?: ShipShop,
  /** When set, shows material instead of credits (buildMode === "queue", #986). */
  queueMode?: QueueShelf,
): DesignerPartGroup[] {
  const { part: offers, furniture: furniturePrice } = shop ?? FREE,
    price = (n: number) => (shop ? credits(n) : "");
  const used = new Map<string, number>();
  if (design.ship !== design.original) {
    const origCount = new Map<string, number>();
    for (const p of vesselPieces(design.original, design.catalog))
      origCount.set(p.what, (origCount.get(p.what) ?? 0) + 1);
    const nowCount = new Map<string, number>();
    for (const p of design.pieces)
      nowCount.set(p.what, (nowCount.get(p.what) ?? 0) + 1);
    for (const [what, n] of nowCount) {
      const diff = n - (origCount.get(what) ?? 0);
      if (diff > 0) used.set(what, diff);
    }
  }
  const parts = (
    inside: boolean,
    room: (part: PrefabComponentSpec) => string,
  ) =>
    design.catalog.list().flatMap((part): DesignerPart[] => {
      if (part.attach.includes("interior") !== inside) return [];
      const taken = used.get(part.id) ?? 0;
      if (queueMode) {
        const off = room(part);
        return [
          {
            id: part.id,
            name: part.label,
            size: tiles(part.cells),
            price: queuePartPrice(design, part.id, queueMode, taken),
            picture: shipPartIcon(part.id),
            ...(off ? { off } : {}),
          },
        ];
      }
      const offer = offers(part.id);
      if (!offer) return [];
      const own = offer.own ?? 0,
        left = own + offer.left - taken;
      const off =
        room(part) ||
        (left > 0
          ? ""
          : offer.again
            ? `Sold out, more ${offer.again}`
            : "Sold out");
      return [
        {
          id: part.id,
          name: part.label,
          size: tiles(part.cells),
          price: own > taken ? "Yours" : price(offer.price),
          picture: shipPartIcon(part.id),
          ...(off ? { off } : {}),
        },
      ];
    });
  const structureOnly = !design.profile.kinds.length;
  const groups: DesignerPartGroup[] = [
    {
      id: "rooms",
      label: "Rooms",
      icon: "room",
      note: "Stamp a room onto free hull tiles. Doors open automatically where it meets another room.",
      parts: roomsFor(design).map((stamp) => {
        const toolId = roomStampToolId(stamp.id);
        const fits = design.hasPlace(toolId);
        const size = `${stamp.size[0]} × ${stamp.size[1]} m`;
        if (queueMode) {
          return {
            id: toolId,
            name: stamp.name,
            size,
            price: materialCostLabel(
              roomStampEstimate(stamp, design.catalog).rawTotal,
            ),
            ...(fits ? {} : noRoomFor(design, stamp)),
          };
        }
        const cost = shop?.room ? shop.room(stamp.id) : shop ? undefined : 0;
        return {
          id: toolId,
          name: stamp.name,
          size,
          price: shop ? (cost === undefined ? "" : price(cost)) : "",
          ...(!fits
            ? noRoomFor(design, stamp)
            : shop?.room && cost === undefined
              ? { off: "No material for it here" }
              : {}),
        };
      }),
    },
    {
      id: "walls",
      label: "Walls and doors",
      icon: "room",
      note: "Between two rooms, one at a time.",
      parts: (Object.keys(WALL_TOOLS) as WallTool[]).map((id) => ({
        id,
        name: design.name(id),
        size: WALL_SIZES[id],
        price:
          shop || queueMode
            ? id === "__wall-open__"
              ? "100% back"
              : materialCostLabel(
                  STRUCTURE_MATERIALS[id === "__wall-door__" ? "door" : "wall"](
                    1,
                  ),
                )
            : "",
        ...(design.hasPlace(id) ? {} : { off: "Add rooms first" }),
      })),
    },
    {
      id: "machines",
      label: "Machines",
      icon: "reactor",
      parts: parts(
        true,
        ({ id, cells }) =>
          jumpPartHullProblem(id, design.ship.sizeClass) ??
          (hasFloorFor(design, cells) ? "" : `Needs ${tiles(cells)} of floor`),
      ),
    },
    {
      id: "furniture",
      label: "Furniture",
      icon: "seat",
      parts: CABIN_FURNITURE.filter(
        (piece) => (!shop && !queueMode) || furniture(piece),
      ).map(({ id, name, texels }) => {
        if (queueMode) {
          return {
            id,
            name,
            size: `${metres(texels[0])} × ${metres(texels[1])} m`,
            price: materialCostLabel(
              pieceMaterialBill("furniture", id, design.catalog),
            ),
            picture: cabinIcon(id),
          };
        }
        const cost = furniturePrice(id);
        return {
          id,
          name,
          size: `${metres(texels[0])} × ${metres(texels[1])} m`,
          price: cost === undefined ? "" : price(cost),
          picture: cabinIcon(id),
          ...(cost === undefined ? { off: "No material for it here" } : {}),
        };
      }),
    },
    {
      id: "outside",
      label: "Outside",
      icon: "thruster",
      note: structureOnly
        ? "Add or remove hull tiles on this deck."
        : "Add or remove hull tiles inside your plan, or mount engines, side guns, and roof parts.",
      parts: [
        {
          id: HULL_ADD_TOOL,
          name: "Add hull tile",
          size: "1 × 1 tile",
          price:
            shop || queueMode
              ? materialCostLabel(STRUCTURE_MATERIALS.roof(1))
              : "",
          ...(design.hasPlace(HULL_ADD_TOOL)
            ? {}
            : { off: "No room left inside your hull plan" }),
        },
        ...PLAYER_HULL_SHAPES.filter((s) => s !== "square").map((shape) => {
          const toolId = hullShapeToolId(shape);
          const spec = G.shapeTiles[shape];
          const area = Math.max(0.5, hullTileArea(shape));
          return {
            id: toolId,
            name: spec.label,
            size: `${spec.size[0]} × ${spec.size[1]} tile${spec.size[0] * spec.size[1] === 1 ? "" : "s"}`,
            price:
              shop || queueMode
                ? materialCostLabel(STRUCTURE_MATERIALS.roof(area))
                : "",
            ...(design.hasPlace(toolId)
              ? {}
              : {
                  off: spec.concave
                    ? `Goes into an inner corner of the hull with ${spec.size[0]} m of side both ways`
                    : "No room left inside your hull plan",
                }),
          };
        }),
        {
          id: HULL_REMOVE_TOOL,
          name: "Remove hull tile",
          size: "Hull tile",
          price: shop || queueMode ? "100% back" : "",
          ...(design.hasPlace(HULL_REMOVE_TOOL)
            ? {}
            : { off: "No exterior hull tile can be removed" }),
        },
        ...(structureOnly
          ? []
          : parts(false, ({ id }) =>
              design.hasPlace(id)
                ? ""
                : design.pieces.some(({ what }) => what === id)
                  ? "Already in every place for it"
                  : "No place for it on this ship",
            )),
      ],
    },
  ];
  return structureOnly
    ? groups.filter(({ id }) => id !== "machines" && id !== "furniture")
    : groups;
}

/** Only what fits in the place of the chosen piece. */
export const swapGroups = (
  design: ShipDesign,
  shop?: ShipShop,
  queueMode?: QueueShelf,
): DesignerPartGroup[] => [
  {
    id: "swap",
    label: "Fits in this place",
    icon: "refresh",
    parts: (design.swapping ?? []).map((id) => ({
      id,
      name: design.name(id),
      size: tiles(design.catalog.get(id)!.cells),
      price: queueMode
        ? queuePartPrice(design, id, queueMode)
        : shop
          ? credits(shop.part(id)?.price ?? 0)
          : "",
      picture: shipPartIcon(id),
    })),
  },
];

const tonnes = (kg: number) => `${(kg / 1000).toFixed(1)} t`;
const kw = (w: number) => Math.round(w / 1000).toLocaleString("en-US");

export function numberGroups(
  before: PrefabStats,
  now: PrefabStats,
  shield: { before: PlannedShield; now: PlannedShield },
  station = false,
  controls?: ReturnType<typeof plannedControls>,
): PropertyGroup[] {
  const protects = (
    id: string,
    label: string,
    write: (s: ShieldStrength) => string,
  ) => {
    const [a, b] = [shield.before.now, shield.now.now],
      [from, to] = [write(a), write(b)];
    return {
      ...{ id, label, kind: "fact" as const },
      value: from === to ? to : `${from} → ${to}`,
      ...(from !== to && {
        tone:
          b.chargePerM2 > a.chargePerM2
            ? ("success" as const)
            : ("warning" as const),
      }),
    };
  };
  const { more } = shield.now;
  const plain = (id: string, label: string, value: string) => ({
    ...{ id, label, value, kind: "fact" as const },
  });
  const fact = (
    id: string,
    label: string,
    read: (s: PrefabStats) => number,
    write: (n: number) => string,
    more?: "better" | "worse",
  ) => {
    const [a, b] = [write(read(before)), write(read(now))],
      up = read(now) > read(before);
    return {
      id,
      label,
      kind: "fact" as const,
      value: a === b ? b : `${a} → ${b}`,
      ...(a === b || !more
        ? {}
        : {
            tone: ((more === "better") === up ? "success" : "warning") as
              "success" | "warning",
          }),
    };
  };
  const level = (id: string, label: string, used: number, of: number) => ({
    id,
    label,
    kind: "level" as const,
    value: of ? Math.min(1, used / of) : 1,
    text: `${kw(used)} of ${kw(of)} kW`,
    ...(used > of
      ? { tone: "danger" as const }
      : used > of * 0.9
        ? { tone: "warning" as const }
        : {}),
  });
  return [
    {
      id: "fly",
      title: station ? "Anchored station" : "How it flies",
      fields: [
        fact("mass", "Weight", (s) => s.massKg, tonnes),
        ...(station
          ? []
          : [
              fact(
                "acceleration",
                "Acceleration",
                (s) => s.accelerationMs2,
                (n) => `${n.toFixed(2)} m/s²`,
                "better",
              ),
            ]),
      ],
    },
    {
      id: "live",
      title: "What it carries",
      fields: [
        fact("beds", "Beds", (s) => s.beds, String, "better"),
        fact(
          "cargo",
          "Cargo floor",
          (s) => s.cargoCells,
          (n) => `${n} m²`,
          "better",
        ),
      ],
    },
    {
      id: "run",
      title: "How it runs",
      fields: [
        level("power", "Power", now.powerDrawW, now.powerGenerationW),
        level("heat", "Heat", now.heatGenerationW, now.heatUsableW),
        ...(controls
          ? [
              {
                ...plain("controls", "Controls", controls.text),
                ...(controls.add && { tone: "warning" as const }),
              },
            ]
          : []),
        ...(now.heatUsableW < now.heatDissipationW
          ? [
              {
                ...plain("pump", "Cooling", "Add a coolant pump"),
                tone: "warning" as const,
              },
            ]
          : []),
      ],
    },
    {
      id: "shield",
      title: "What protects it",
      fields: [
        protects("shield", "Shield", shieldPerM2),
        protects("edge", "Storm, edge", (s) => stormTime(s, "edge")),
        protects("heart", "Storm, heart", (s) => stormTime(s, "heart")),
      ],
    },
    {
      id: "more-shield",
      title: oneMore(more),
      fields: [
        ...(more.needsEmitter
          ? [plain("emitter", "Also needs", "An emitter")]
          : []),
        plain("shield", "Shield", shieldPerM2(more)),
        plain("edge", "Storm, edge", stormTime(more, "edge")),
        plain("heart", "Storm, heart", stormTime(more, "heart")),
      ],
    },
  ];
}

const roomAt = (ship: ShipPrefabDocumentV1, p: VesselPiece) => {
  const [x, y] = [(p.rect[0] + p.rect[2]) / 2, (p.rect[1] + p.rect[3]) / 2];
  return ship.rooms.find(
    ({ rect: r }) => x >= r[0] && x < r[2] && y >= r[1] && y < r[3],
  )?.label;
};
const counted = (pieces: readonly VesselPiece[]) => {
  const kinds = new Map<string, VesselPiece[]>();
  for (const p of pieces) kinds.set(p.what, [...(kinds.get(p.what) ?? []), p]);
  return [...kinds].map(([what, all]) => ({
    what,
    name: nameText(all[0]!.name) + (all.length > 1 ? ` × ${all.length}` : ""),
    count: all.length,
  }));
};

const movedBy = (a: VesselPiece, b: VesselPiece) => {
  const far = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
  return far < 0.05 ? "Turned" : `${far.toFixed(1)} m further`;
};

const number = (n: number, digits = 0) =>
  n.toLocaleString("en", { maximumFractionDigits: digits });
/** "30 mm autocannon × 1,500" */
const roundsText = (id: string, n: number) =>
  `${inventoryDefinition(id).name.replace(/ crate$/, "")} × ${number(n)}`;

/** Quote just the next core, after allowing for cores already in this order. */
export function controlWarning(
  design: ShipDesign,
  offer: PartOffer | undefined,
  add: (() => void) | undefined,
  queue: boolean,
  failure?: string,
) {
  const controls = plannedControls(design.ship, design.catalog.revision);
  if (design.ship.station || !controls.add) return;
  const count = (doc: typeof design.ship) =>
    doc.mounts.filter((m) => m.component === SMALL_CORE).length;
  const needed =
    count(design.ship) -
    (design.profile.unbuilt ? 0 : count(design.original)) +
    1;
  const price =
    needed <= (offer?.own ?? 0)
      ? "Use your core."
      : offer && offer.left + (offer.own ?? 0) >= needed
        ? queue
          ? `Buy separately for ${credits(offer.price)}${offer.shop ? " at " + offer.shop : ""}.`
          : `One core costs ${credits(offer.price)}.`
        : "Bring a core. None for sale here.";
  return {
    tone: "warning" as const,
    title: `${controls.text} controls in use`,
    detail: `Some parts will stay without control. ${failure ?? (controls.add > 1 ? controls.advice + ". " : "") + price}`,
    action:
      add && !failure
        ? { label: "Add a Computer core SM", run: add }
        : undefined,
  };
}

export function orderView(
  design: ShipDesign,
  price: (order: ShipOrder) => ShipQuote,
  contents: ShipContents = {},
) {
  const order = shipOrder(design.original, design.ship, design.catalog),
    quote = price(order),
    { rounds, lost } = shipLeftovers(
      order,
      design.ship,
      design.catalog,
      contents,
    );
  const isPart = (p: VesselPiece) => !!design.catalog.get(p.what);
  const prices: DesignerPriceLine[] = [];
  let parts = 0;
  for (const { what, name } of counted(order.goesIn.filter(isPart))) {
    const id = shipPartItemId(what),
      cost = quote.bought
        .filter((b) => b.definitionId === id)
        .reduce((sum, b) => sum + b.credits, 0);
    parts += cost;
    prices.push({
      label: quote.own[id] && !cost ? `${name}, already yours` : name,
      price: credits(cost),
    });
  }
  const hullTilesOf = (doc: typeof design.original) =>
    doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)?.tiles ?? [];
  const tileKey = (t: ShapeTilePlacement) =>
    `${t.shape}:${t.x},${t.y},${t.rot},${t.reflected ? 1 : 0}`;
  const origHullKeys = new Set(hullTilesOf(design.original).map(tileKey));
  const nowHullKeys = new Set(hullTilesOf(design.ship).map(tileKey));
  // The tiles of a new nose are told as one thing.
  const modules = order.modules ?? [],
    loose = (t: ShapeTilePlacement) =>
      t.x < NOSE_X || !modules.some(({ slot }) => slot === "nose");
  const addedHullTiles = hullTilesOf(design.ship).filter(
    (t) => !origHullKeys.has(tileKey(t)) && loose(t),
  );
  const removedHullTiles = hullTilesOf(design.original).filter(
    (t) => !nowHullKeys.has(tileKey(t)) && loose(t),
  );
  const hullAdded = addedHullTiles.length;
  const hullRemoved = removedHullTiles.length;
  const hullTileSummary = (tilesList: readonly ShapeTilePlacement[]) => {
    if (tilesList.length === 1) {
      const only = tilesList[0]!;
      return only.shape === "square"
        ? "HULL TILE"
        : `${G.shapeTiles[only.shape].label.toUpperCase()} HULL TILE`;
    }
    return `${tilesList.length} HULL TILES`;
  };
  const origRooms = new Map(
    design.original.rooms
      .filter((r) => (r.deck ?? 0) === 0)
      .map((r) => [r.id, r]),
  );
  const nowRooms = new Map(
    design.ship.rooms.filter((r) => (r.deck ?? 0) === 0).map((r) => [r.id, r]),
  );
  const addedRooms = [...nowRooms.values()].filter((r) => !origRooms.has(r.id));
  const removedRooms = [...origRooms.values()].filter(
    (r) => !nowRooms.has(r.id),
  );
  const movedRooms = [...nowRooms.values()].filter((r) => {
    const prev = origRooms.get(r.id);
    return prev && prev.rect.join(",") !== r.rect.join(",");
  });
  const walls = wallLines(design),
    sizeOf = ({ rect: [x0, y0, x1, y1] }: { rect: readonly number[] }) =>
      `${x1! - x0!} × ${y1! - y0!} m`;
  const material = quote.credits - parts;
  if (material > 0)
    prices.push({
      label:
        hullAdded > 0 ||
        addedRooms.length > 0 ||
        walls.length > 0 ||
        modules.length > 0
          ? "Hull, walls & build material"
          : order.look
            ? "Paint and other material"
            : order.lines
              ? "Pipes, cables and other material"
              : "Material for furniture",
      price: credits(material),
    });
  if (hullRemoved > 0)
    prices.push({
      label: `${hullRemoved} hull tile${hullRemoved === 1 ? "" : "s"} removed (100% back)`,
      price: credits(0),
    });
  for (const r of removedRooms)
    prices.push({
      label: `${nameText(r.label)} removed (100% back)`,
      price: credits(0),
    });
  for (const { name } of counted(order.comesOut))
    prices.push({ label: `${name}, taken out`, price: credits(0) });
  if (!prices.length) {
    for (const r of movedRooms)
      prices.push({ label: `${nameText(r.label)}, moved`, price: credits(0) });
    for (const { name } of counted(order.moves.map(({ to }) => to)))
      prices.push({ label: `${name}, moved`, price: credits(0) });
  }
  const place = (p: VesselPiece, ship = design.ship) =>
      roomAt(ship, p) ?? "ON THE HULL",
    left = Object.keys(order.left).length ? order.left : undefined;
  const changes: ChangeItem[] = [
    ...(design.profile.unbuilt
      ? [
          {
            id: "hull",
            group: "Goes in",
            label: `HULL, ${hullTilesOf(design.ship).length} TILES`,
            after: "WITH ROOF AND WALLS",
          },
        ]
      : []),
    ...(order.lines
      ? [
          {
            ...{ id: "lines", group: "Moves", label: UNDER_FLOOR },
            before: design.original.serviceLines ? "AS LAID" : "STANDARD",
            after: design.ship.serviceLines ? "AS YOU LAID THEM" : "STANDARD",
          },
        ]
      : []),
    ...modules.map(({ slot, from, to }) => ({
      ...{ id: `module-${slot}`, group: "Modules" },
      label: fighterSlotLabel(slot),
      before: from ? fighterModuleLabel(slot, from) : "Changed by hand",
      after: fighterModuleLabel(slot, to),
    })),
    ...(order.look ?? []).map((change) => ({
      id: `look-${change}`,
      group: "Look",
      ...lookLine(change, shipLookOf(design.original), shipLookOf(design.ship)),
    })),
    ...(hullAdded > 0
      ? [
          {
            id: "hull-tiles-added",
            group: "Goes in",
            label: hullTileSummary(addedHullTiles),
            after: "HULL EXTERIOR",
          },
        ]
      : []),
    ...addedRooms.map((r) => ({
      id: `room-add-${r.id}`,
      group: "Goes in",
      label: `${nameText(r.label)} (${r.rect[2] - r.rect[0]} × ${r.rect[3] - r.rect[1]} m)`,
      after: "DECK ROOM",
    })),
    ...walls.filter(({ group }) => group === "Goes in"),
    ...order.goesIn.map((p) => ({
      id: p.id,
      group: "Goes in",
      label: nameText(p.name),
      after: place(p),
    })),
    ...(hullRemoved > 0
      ? [
          {
            id: "hull-tiles-removed",
            group: "Comes out",
            label: hullTileSummary(removedHullTiles),
            before: "HULL EXTERIOR",
            after: "All material back",
          },
        ]
      : []),
    ...walls.filter(({ group }) => group === "Comes out"),
    ...removedRooms.map((r) => ({
      id: `room-rem-${r.id}`,
      group: "Comes out",
      label: nameText(r.label),
      before: "DECK ROOM",
      after: "All material back",
    })),
    ...movedRooms.map((r) => ({
      id: `room-move-${r.id}`,
      group: "Moves",
      label: nameText(r.label),
      before: "DECK ROOM",
      after:
        sizeOf(r) === sizeOf(origRooms.get(r.id)!)
          ? "NEW POSITION"
          : `NOW ${sizeOf(r)}`,
    })),
    ...order.comesOut.map((p) => ({
      id: p.id,
      group: "Comes out",
      label: nameText(p.name),
      before: place(p, design.original),
      after: isPart(p)
        ? "All of it back"
        : returnedMaterialText(
            pieceMaterialBill("furniture", p.what, design.catalog),
          ),
    })),
    ...(left
      ? // One line for each material: a long list in one line was cut off.
        Object.entries(left)
          .filter(([, quantity]) => quantity > 0)
          .sort(([, a], [, b]) => b - a)
          .map(([id, quantity], i) => ({
            id: `material-left-${id}`,
            group: "Comes out",
            label: i ? "" : "Material left over",
            before: i ? "" : "WALLS AND FLOORS",
            after: returnedMaterialText({ [id]: quantity }),
          }))
      : []),
    ...Object.entries(rounds).map(([id, quantity]) => ({
      ...{ id, group: "Comes out", label: roundsText(id, quantity) },
      ...{ before: "Inside", after: "Freight exchange" },
    })),
    ...order.moves.map(({ from, to }) => ({
      id: to.id,
      group: "Moves",
      label: nameText(to.name),
      before: place(from, design.original),
      after:
        place(from, design.original) === place(to)
          ? movedBy(from, to)
          : place(to),
    })),
    ...(design.profile.unbuilt
      ? []
      : [
          {
            id: "stays",
            group: "Stays",
            label: "Everything else",
            before: `${order.stays} pieces`,
            after: "As it is",
          },
        ]),
  ];
  const [short] = quote.missing;
  const gone = [
    ...(lost.fuelL >= 1 ? [`${number(lost.fuelL)} L of fuel`] : []),
    ...(lost.quantumL >= 1
      ? [`${number(lost.quantumL)} L of quantum fuel`]
      : []),
    ...(lost.chargeKwh >= 0.1
      ? [`${number(lost.chargeKwh, 1)} kWh of charge`]
      : []),
  ];
  return {
    /** What nobody gets back, in words. */
    lost: gone.length
      ? {
          title: "This is lost",
          detail: `${gone.join(", ")}. The tanks and batteries of the new design cannot hold more.`,
        }
      : undefined,
    order,
    prices,
    total: quote.credits,
    changes,
    /** Why the yard cannot start. */
    missing: short && `The shops do not have enough: ${nameText(short.name)}`,
  };
}

/** What lines cost that somebody laid; the standard ones come with every ship. */
export function linesWords(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const cost = designLinesCost(doc, catalog.revision);
  return Object.keys(cost).length
    ? `These lines take ${returnedMaterialText(cost)} more than the standard ones`
    : "These lines take no more material than the standard ones";
}

const TOWARD = {
  fore: [1, 0],
  port: [0, 1],
  aft: [-1, 0],
  starboard: [0, -1],
} as const;
const STAND_M = 0.6;
/** The strip of floor before a piece, and the way one looks from there. */
export function frontOf({
  what,
  turn,
  rect,
}: VesselPiece): DesignerBox["front"] {
  const [x, y] = TOWARD[turn ?? "fore"],
    // A desk is turned the way the person at it looks.
    out = interiorArtQuarterTurns(what) ? -1 : 1,
    [dx, dy] = [x * out, y * out];
  return {
    rect: [
      dx > 0 ? rect[2] : dx < 0 ? rect[0] - STAND_M : rect[0],
      dy > 0 ? rect[3] : dy < 0 ? rect[1] - STAND_M : rect[1],
      dx > 0 ? rect[2] + STAND_M : dx < 0 ? rect[0] : rect[2],
      dy > 0 ? rect[3] + STAND_M : dy < 0 ? rect[1] : rect[3],
    ],
    toward: [0 - dx, 0 - dy],
  };
}

/** Kinds of lines, in the colours of the systems view. */
const LINES = {
  power: { label: "Power", color: "#f2a75b" },
  data: { label: "Data", color: "#aa97f7" },
  coolant: { label: "Coolant", color: "#55d1df" },
  fuel: { label: "Fuel", color: "#ed7186" },
  ventilation: { label: "Air", color: "#91c879" },
  ammo: { label: "Ammunition", color: "#d8c27a" },
  quantum: { label: "Quantum fuel", color: "#f4f7ff" },
} as const;
/** What a part connects to, or what it is too far from. Advice: it never stops a ship. */
function noteOf(design: ShipDesign, what: string) {
  const advice = design.connections()?.advice;
  if (advice) return { note: { text: advice, advice: true } };
  const lines = connectionChannels(what, design.catalog);
  return lines.length
    ? {
        note: {
          text: `Connects to: ${lines.map((l) => LINES[l].label.toLowerCase()).join(", ")}`,
        },
      }
    : {};
}

/** What the screen over the ship shows. */
const borders = new WeakMap<
  ShipPrefabDocumentV1,
  Omit<DesignerPlan, "crossed">
>();
/** The border with the tiles the hull stands on. */
function borderOf({ ship, catalog }: ShipDesign, border: VesselPlan) {
  const { size, length, width, rect } = border;
  let plan = borders.get(ship);
  if (plan?.rect.join() !== rect.join()) {
    const hulls = ship.volumes.map((v) => volumeGeometry(v).outline),
      solid: [number, number, number, number][] = [];
    for (let x = rect[0]; x < rect[2]; x++)
      for (let y = rect[1]; y < rect[3]; y++)
        if (hulls.some((o) => o && insideOutline(o, x + 0.5, y + 0.5)))
          solid.push([x, y, x + 1, y + 1]);
    // Engines and thrusters stick out, and stand on the line.
    for (const p of vesselPieces(ship, catalog))
      if (p.kind === "side") solid.push(p.rect);
    plan = {
      ...{ rect, solid, solidM: 2.2 },
      label: `PLAN ${size}: ${length} × ${width} m`,
    };
    borders.set(ship, plan);
  }
  return plan;
}
export function worldView(
  design: ShipDesign,
  project: PlanProjection,
  hovered?: VesselPiece,
  /** The renderer shows the held piece itself. */
  modelled = false,
  border?: VesselPlan,
): DesignerWorldProps {
  const box = (p: VesselPiece) => ({
    rect: p.rect,
    z: [0, pieceHeight(p.what, design.catalog)] as const,
  });
  const {
      held,
      selected,
      selectedRoom,
      fitting,
      sideSlots,
      engineSlots,
      hullCells,
      hullRemoveTiles,
      roomCells,
    } = design,
    preview = design.preview(),
    holdingHull = !!held && isHullTool(held.what),
    holdingRoom = !!held && (!!held.roomFrom || isRoomTool(held.what)),
    holdingWall = !!held && isWallTool(held.what),
    holdingSideGun =
      !!held &&
      !!design.catalog.get(held.what) &&
      isSidePart(design.catalog.get(held.what)!),
    holdingEngine =
      !!held && design.catalog.get(held.what)?.category === "propulsion",
    holdingRoof =
      !!held &&
      !!design.catalog.get(held.what)?.attach.includes("top") &&
      !design.catalog.get(held.what)?.attach.includes("interior"),
    holdingOutside =
      holdingHull ||
      holdingWall ||
      holdingRoom ||
      holdingSideGun ||
      holdingEngine ||
      holdingRoof,
    firingArc =
      (holdingSideGun ? preview?.firingArc : undefined) ??
      (!held ? design.arcFor(selected) : undefined);
  const doorBox = preview?.door
    ? (() => {
        const { a, b } = preview.door;
        const horiz = a[1] === b[1];
        const rect: [number, number, number, number] = horiz
          ? [
              Math.min(a[0], b[0]) + 0.1,
              a[1] - 0.15,
              Math.max(a[0], b[0]) - 0.1,
              a[1] + 0.15,
            ]
          : [
              a[0] - 0.15,
              Math.min(a[1], b[1]) + 0.1,
              a[0] + 0.15,
              Math.max(a[1], b[1]) - 0.1,
            ];
        return { rect, z: [0, 2.2] as const };
      })()
    : undefined;
  return {
    project,
    ...(border
      ? {
          plan: {
            ...borderOf(design, border),
            crossed: preview?.code === "plan.outside",
          },
        }
      : {}),
    ...(design.middle === undefined ? {} : { middle: middleOf(design) }),
    modelled: holdingRoom || holdingWall ? false : modelled,
    ...(fitting
      ? { places: fitting.places.map(box) }
      : holdingRoom && roomCells.length
        ? {
            places: roomCells.map(([x, y]) => ({
              rect: [x, y, x + 1, y + 1] as const,
              z: [0, 0.12] as const,
            })),
          }
        : holdingHull &&
            held?.what === HULL_REMOVE_TOOL &&
            hullRemoveTiles.length
          ? {
              places: hullRemoveTiles.map((tile) => {
                const [tw, th] = placedTileSize(tile);
                return {
                  rect: [tile.x, tile.y, tile.x + tw, tile.y + th] as const,
                  z: [0, 2.31] as const,
                  ...(tile.shape !== "square"
                    ? { polygon: placedTilePolygon(tile) }
                    : {}),
                };
              }),
            }
          : holdingHull && hullCells.length
            ? {
                places: hullCells.map(([x, y]) => ({
                  rect: [x, y, x + 1, y + 1] as const,
                  z: [0, held?.what === HULL_ADD_TOOL ? 2.31 : 0.14] as const,
                })),
              }
            : holdingSideGun && sideSlots.length
              ? { places: sideSlots.map((s) => ({ rect: s.rect, z: s.z })) }
              : holdingEngine && engineSlots.length
                ? { places: engineSlots.map((s) => ({ rect: s.rect, z: s.z })) }
                : {}),
    ...(held && !holdingOutside ? { floors: design.floors } : {}),
    ...(hovered && hovered.id !== selected?.id && !held
      ? { hovered: box(hovered) }
      : {}),
    ...(selected && !held
      ? { selected: box(selected) }
      : selectedRoom && !held
        ? { selected: { rect: selectedRoom.rect, z: [0, 2.31] as const } }
        : {}),
    ...(firingArc ? { firingArc } : {}),
    connections: design
      .connections()
      ?.points.map(({ channel, at, z }) => ({ at, z, ...LINES[channel] })),
    ...(held?.from
      ? { from: box(held.from) }
      : held?.roomFrom
        ? { from: { rect: held.roomFrom.rect, z: [0, 2.31] as const } }
        : {}),
    ...(preview && held
      ? {
          held: {
            boxes: [
              ...preview.pieces.map((p) => ({
                ...box(p),
                ...(preview.polygon ? { polygon: preview.polygon } : {}),
                ...(p.kind === "side" || p.kind === "roof"
                  ? {}
                  : { front: frontOf(p) }),
              })),
              ...(preview.twins ?? []).map(({ piece, polygon }) => ({
                ...box(piece),
                ...(polygon ? { polygon } : {}),
              })),
              ...(doorBox ? [doorBox] : []),
            ],
            label:
              held.what === HULL_ADD_TOOL
                ? "Add 1 × 1 m hull tile here"
                : isHullAddTool(held.what)
                  ? `Add ${design.name(held.what)} hull tile here`
                  : isWallTool(held.what)
                    ? `${design.name(held.what)} here`
                    : held.what === HULL_REMOVE_TOOL
                      ? "Remove hull tile (100% material back)"
                      : holdingRoom
                        ? `${nameText(held.roomFrom ? held.roomFrom.label : design.name(held.what))} fits here${preview.door ? ` · door to ${nameText(preview.door.neighborLabel)}` : ""}`
                        : preview.replaces
                          ? `Click to replace ${nameText(preview.replaces)}`
                          : holdingSideGun && preview.firingArc
                            ? `${nameText(design.name(held.what))} fits here · arc ${preview.firingArc.freePercent}% free`
                            : `${nameText(design.name(held.what))} fits here`,
            ...(preview.why
              ? {
                  why: said(
                    design,
                    preview.why,
                    held.roomFrom
                      ? held.roomFrom.label
                      : design.name(held.what),
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
}

/** The line between the two sides, a little longer than the ship. */
function middleOf({ ship, middle }: ShipDesign) {
  const [x0, , x1] = prefabBounds(ship.volumes.map(volumeGeometry));
  return [
    [x0 - 2, middle!],
    [x1 + 2, middle!],
  ] as const;
}
const LOOKS = {
  fore: "ahead",
  aft: "back",
  port: "to port",
  starboard: "to starboard",
} as const;
export function pieceView(
  design: ShipDesign,
  /** Machines and guns that can be had. */
  offered: () => readonly string[],
  changed: () => void,
): ShipDesignerProps["piece"] {
  const act = (run: () => void) => () => {
    run();
    changed();
  };
  const { held, selected, fitting } = design;
  if (fitting)
    return {
      name: design.name(fitting.what),
      detail: fitting.places.length
        ? "Click the part it should replace"
        : "Nothing on this ship can make room for it",
      ...noteOf(design, fitting.what),
      held: true,
      actions: [
        {
          id: "stop",
          label: "Put away",
          icon: "close",
          hint: "Esc",
          run: act(design.drop),
        },
      ],
    };
  if (held) {
    const hullShape = hullShapeFromTool(held.what);
    const roomTool = !!held.roomFrom || isRoomTool(held.what);
    const isSide =
      !!design.catalog.get(held.what) &&
      isSidePart(design.catalog.get(held.what)!);
    const isEngine = design.catalog.get(held.what)?.category === "propulsion";
    const { roof } = held,
      { otherMount } = design;
    const noTurn =
      (!!roof && !!held.from) ||
      held.what === HULL_ADD_TOOL ||
      held.what === HULL_REMOVE_TOOL ||
      isSide ||
      isEngine;
    return {
      name: held.roomFrom
        ? nameText(held.roomFrom.label)
        : design.name(held.what),
      detail: isWallTool(held.what)
        ? WALL_HINTS[held.what][
            held.turn === "port" || held.turn === "starboard" ? 1 : 0
          ]
        : held.what === HULL_ADD_TOOL
          ? "Click an adjacent 1 × 1 m tile inside your hull plan"
          : hullShape !== undefined
            ? "Click along a straight hull edge inside your plan (R turns)"
            : held.what === HULL_REMOVE_TOOL
              ? "Click an exterior hull tile outside rooms (100% material back)"
              : roomTool
                ? held.roomFrom
                  ? "Click free hull tiles next to another room (R turns). Door opens automatically"
                  : "Click free hull tiles next to another room (R turns). Door opens automatically"
                : roof
                  ? `${roof.kind === "turret" ? "Turning mount, starts" : "Fixed mount, looks"} ${LOOKS[roof.facing]}. ${held.from ? "Click where it should stand on the roof" : "Click a free place on the roof, or a gun of its size"}`
                  : isEngine
                    ? "Click a hull socket with clear exhaust behind it"
                    : isSide
                      ? held.from
                        ? "Click a free port or starboard hull tile"
                        : "Click a free port or starboard hull tile. The next click adds one more"
                      : held.from
                        ? "Click where it should stand"
                        : "Click where it should stand. The next click adds one more",
      ...noteOf(design, held.what),
      held: true,
      actions: [
        ...(noTurn
          ? []
          : [
              {
                id: "turn",
                label: "Turn",
                icon: "rotate-cw" as const,
                hint: "R",
                run: act(() => design.turnHeld()),
              },
            ]),
        ...(otherMount
          ? [
              {
                id: "swap",
                label:
                  otherMount === "turret" ? "Turning mount" : "Fixed mount",
                icon: "refresh" as const,
                hint: "X",
                run: act(() => design.switchMount()),
              },
            ]
          : []),
        {
          id: "stop",
          label: "Put away",
          icon: "close",
          hint: "Esc",
          run: act(design.drop),
        },
      ],
    };
  }
  if (!selected) {
    const room = design.selectedRoom;
    if (!room) return undefined;
    const w = room.rect[2] - room.rect[0];
    const h = room.rect[3] - room.rect[1];
    const blocked = design.roomRemoveBlocked(room.id);
    return {
      name: nameText(room.label),
      detail: `${w} × ${h} m room${blocked ? ` · ${blocked}` : " · 100% material back on removal"}`,
      actions: [
        ...(!blocked
          ? [
              {
                id: "move",
                label: "Move",
                icon: "move" as const,
                hint: "M",
                run: act(() => design.liftRoom(room.id)),
              },
              {
                id: "out",
                label: "Take out",
                icon: "remove" as const,
                hint: "Delete",
                danger: true,
                run: act(() => void design.takeOutRoom(room.id)),
              },
            ]
          : []),
      ],
    };
  }
  if (design.swapping)
    return {
      name: selected.name,
      detail: design.swapping.length
        ? "Choose what comes in its place"
        : "Nothing else fits in this place",
      actions: [
        {
          id: "stop",
          label: "Keep it",
          icon: "close",
          hint: "Esc",
          run: act(design.drop),
        },
      ],
    };
  const lock = design.lockOn(selected);
  if (lock)
    return {
      name: selected.name,
      detail: lock,
      ...noteOf(design, selected.what),
      actions: [],
    };
  const inside = selected.kind === "part" || selected.kind === "furniture";
  const selectedSpec = design.catalog.get(selected.what);
  const sideGun =
    selected.kind === "side" && !!selectedSpec && isSidePart(selectedSpec);
  const engine =
    selected.kind === "side" && selectedSpec?.category === "propulsion";
  const editableOutside = sideGun || engine || selected.kind === "roof";
  const arc = sideGun ? design.arcFor(selected) : undefined;
  const sideDetail = sideGun
    ? `${selected.turn === "starboard" ? "Starboard" : "Port"} side${arc ? ` · Firing arc ${arc.freePercent}% free (±${Math.round(arc.arcDeg / 2)}°)` : ""}`
    : engine
      ? `Hull socket (${selected.turn ?? "aft"} exhaust)`
      : (roomAt(design.ship, selected) ?? "On the hull");
  return {
    name: selected.name,
    detail: sideDetail,
    ...noteOf(design, selected.what),
    actions: [
      ...(inside || editableOutside
        ? [
            {
              id: "move",
              label: "Move",
              icon: "move" as const,
              hint: "M",
              run: act(() => design.lift(selected.id)),
            },
          ]
        : []),
      ...(inside
        ? []
        : [
            {
              id: "swap",
              label: "Swap",
              icon: "refresh" as const,
              hint: "X",
              run: act(() => design.startSwap(selected.id, offered())),
            },
          ]),
      ...(inside || editableOutside
        ? [
            {
              id: "out",
              label: "Take out",
              icon: "remove" as const,
              hint: "Delete",
              danger: true,
              run: act(() => void design.takeOut(selected.id)),
            },
          ]
        : []),
    ],
  };
}

export const statsOf = (design: ShipDesign, ship = design.ship) =>
  prefabStats(ship, design.catalog);
