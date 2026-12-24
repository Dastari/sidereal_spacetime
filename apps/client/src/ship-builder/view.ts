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
  prefabStats,
  volumeGeometry,
  type PrefabComponentSpec,
  type PrefabStats,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { insideOutline } from "@sidereal/content/construction-grammar";
import { interiorArtQuarterTurns } from "@sidereal/content/ship-furniture";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  shipLeftovers,
  type ShipContents,
} from "@sidereal/sim/ship-build-contents";
import type { ShipQuote } from "@sidereal/sim/ship-build-quote";
import { shipOrder, type ShipOrder } from "@sidereal/sim/ship-order";
import type { VesselPlan } from "@sidereal/sim/vessel-plan";
import { vesselPieces, type VesselPiece } from "@sidereal/sim/vessel-edit";
import { hasFloorFor, pieceHeight, type ShipDesign } from "./design";

export const credits = (n: number) => `${n.toLocaleString("en-US")} cr`;
export interface PartOffer {
  /** What the next one costs now. */
  readonly price: number;
  readonly left: number;
  /** That many of them wait for this player already, and cost nothing. */
  readonly own?: number;
  /** When a ship brings more: "in 2 h 10 min". */
  readonly again?: string;
}
export interface ShipShop {
  /** A part in the shops of this station; undefined when nobody sells it. */
  readonly part: (componentId: string) => PartOffer | undefined;
  /** Undefined when the shops do not have the material for it. */
  readonly furniture: (id: string) => number | undefined;
}
/** For somebody who builds without money. */
const FREE: ShipShop = {
  part: () => ({ price: 0, left: Infinity }),
  furniture: () => 0,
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

/** Everything one can take, with its price and why it cannot be had. */
export function shelfGroups(
  design: ShipDesign,
  /** Left out: every part there is, without a price. */
  shop?: ShipShop,
): DesignerPartGroup[] {
  const { part: offers, furniture: furniturePrice } = shop ?? FREE,
    price = (n: number) => (shop ? credits(n) : "");
  const used = new Map<string, number>();
  for (const { what } of shipOrder(design.original, design.ship, design.catalog)
    .goesIn)
    used.set(what, (used.get(what) ?? 0) + 1);
  const parts = (
    inside: boolean,
    room: (part: PrefabComponentSpec) => string,
  ) =>
    design.catalog.list().flatMap((part): DesignerPart[] => {
      const offer =
        part.attach.includes("interior") === inside
          ? offers(part.id)
          : undefined;
      if (!offer) return [];
      const taken = used.get(part.id) ?? 0,
        own = offer.own ?? 0,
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
  return [
    {
      id: "machines",
      label: "Machines",
      icon: "reactor",
      parts: parts(true, ({ cells }) =>
        hasFloorFor(design, cells) ? "" : `Needs ${tiles(cells)} of floor`,
      ),
    },
    {
      id: "furniture",
      label: "Furniture",
      icon: "seat",
      parts: CABIN_FURNITURE.filter((piece) => !shop || furniture(piece)).map(
        ({ id, name, texels }) => {
          const cost = furniturePrice(id);
          return {
            id,
            name,
            size: `${metres(texels[0])} × ${metres(texels[1])} m`,
            price: cost === undefined ? "" : price(cost),
            picture: cabinIcon(id),
            ...(cost === undefined ? { off: "No material for it here" } : {}),
          };
        },
      ),
    },
    {
      id: "outside",
      label: "Outside",
      icon: "thruster",
      note: "For now an outside part can only take the place of one of the same kind and size.",
      parts: parts(false, ({ id }) =>
        design.hasPlace(id)
          ? ""
          : design.pieces.some(({ what }) => what === id)
            ? "Already in every place for it"
            : "No place for it on this ship",
      ),
    },
  ];
}

/** Only what fits in the place of the chosen piece. */
export const swapGroups = (
  design: ShipDesign,
  shop?: ShipShop,
): DesignerPartGroup[] => [
  {
    id: "swap",
    label: "Fits in this place",
    icon: "refresh",
    parts: (design.swapping ?? []).map((id) => ({
      id,
      name: design.name(id),
      size: tiles(design.catalog.get(id)!.cells),
      price: shop ? credits(shop.part(id)?.price ?? 0) : "",
      picture: shipPartIcon(id),
    })),
  },
];

const tonnes = (kg: number) => `${(kg / 1000).toFixed(1)} t`;
const kw = (w: number) => Math.round(w / 1000).toLocaleString("en-US");

export function numberGroups(
  before: PrefabStats,
  now: PrefabStats,
): PropertyGroup[] {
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
      title: "How it flies",
      fields: [
        fact("mass", "Weight", (s) => s.massKg, tonnes),
        fact(
          "acceleration",
          "Acceleration",
          (s) => s.accelerationMs2,
          (n) => `${n.toFixed(2)} m/s²`,
          "better",
        ),
      ],
    },
    {
      id: "live",
      title: "What it carries",
      fields: [
        fact("crew", "Beds", (s) => s.crew, String, "better"),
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
        level("heat", "Heat", now.heatGenerationW, now.heatDissipationW),
      ],
    },
  ];
}

const roomAt = (design: ShipDesign, p: VesselPiece) => {
  const [x, y] = [(p.rect[0] + p.rect[2]) / 2, (p.rect[1] + p.rect[3]) / 2];
  return design.ship.rooms.find(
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
/** "28 rounds of 30 mm autocannon" */
const roundsText = (id: string, n: number) =>
  `${number(n)} ${n === 1 ? "round" : "rounds"} of ${inventoryDefinition(id).name.replace(/ crate$/, "")}`;

export function orderView(
  design: ShipDesign,
  price: (order: ShipOrder) => ShipQuote,
  contents: ShipContents = {},
) {
  const order = shipOrder(design.original, design.ship, design.catalog),
    quote = price(order),
    { boxes, lost } = shipLeftovers(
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
  const material = quote.credits - parts;
  if (material > 0)
    prices.push({ label: "Material for furniture", price: credits(material) });
  for (const { name } of counted(order.comesOut))
    prices.push({ label: `${name}, taken out`, price: credits(0) });
  if (!prices.length)
    for (const { name } of counted(order.moves.map(({ to }) => to)))
      prices.push({ label: `${name}, moved`, price: credits(0) });
  const place = (p: VesselPiece) => roomAt(design, p) ?? "ON THE HULL";
  const changes: ChangeItem[] = [
    ...order.goesIn.map((p) => ({
      id: p.id,
      group: "Goes in",
      label: nameText(p.name),
      after: place(p),
    })),
    ...order.comesOut.map((p) => ({
      id: p.id,
      group: "Comes out",
      label: nameText(p.name),
      before: place(p),
      after: isPart(p) ? "Freight exchange" : "Its material",
    })),
    ...Object.entries(boxes).map(([id, quantity]) => ({
      ...{ id, group: "Comes out", label: roundsText(id, quantity) },
      ...{ before: "Magazine", after: "Freight exchange" },
    })),
    ...order.moves.map(({ from, to }) => ({
      id: to.id,
      group: "Moves",
      label: nameText(to.name),
      before: place(from),
      after: place(from) === place(to) ? movedBy(from, to) : place(to),
    })),
    {
      id: "stays",
      group: "Stays",
      label: "Everything else",
      before: `${order.stays} pieces`,
      after: "As it is",
    },
  ];
  const [short] = quote.missing;
  const gone = [
    ...Object.entries(lost.rounds).map(([id, n]) => roundsText(id, n)),
    ...(lost.fuelL >= 1 ? [`${number(lost.fuelL)} L of fuel`] : []),
    ...(lost.chargeKwh >= 0.1
      ? [`${number(lost.chargeKwh, 1)} kWh of charge`]
      : []),
  ];
  return {
    /** What nobody gets back, in words. */
    lost: gone.length
      ? {
          title: "This is lost",
          detail: `${gone.join(", ")}. ${[
            Object.keys(lost.rounds).length
              ? "Only full boxes of ammunition go to the Freight exchange."
              : "",
            lost.fuelL >= 1 || lost.chargeKwh >= 0.1
              ? "The tanks and batteries of the new design cannot hold more."
              : "",
          ]
            .filter(Boolean)
            .join(" ")}`,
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

/** What the screen over the ship shows. */
const borders = new WeakMap<
  ShipPrefabDocumentV1,
  Omit<DesignerPlan, "crossed">
>();
/** The border with the tiles the hull stands on. */
function borderOf({ original, catalog }: ShipDesign, border: VesselPlan) {
  const { size, length, width, rect } = border;
  let plan = borders.get(original);
  if (plan?.rect.join() !== rect.join()) {
    const hulls = original.volumes.map((v) => volumeGeometry(v).outline),
      solid: [number, number, number, number][] = [];
    for (let x = rect[0]; x < rect[2]; x++)
      for (let y = rect[1]; y < rect[3]; y++)
        if (hulls.some((o) => o && insideOutline(o, x + 0.5, y + 0.5)))
          solid.push([x, y, x + 1, y + 1]);
    // Engines and thrusters stick out, and stand on the line.
    for (const p of vesselPieces(original, catalog))
      if (p.kind === "side") solid.push(p.rect);
    plan = {
      ...{ rect, solid, solidM: 2.2 },
      label: `PLAN ${size}: ${length} × ${width} m`,
    };
    borders.set(original, plan);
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
  const { held, selected, fitting } = design,
    preview = design.preview();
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
    modelled,
    ...(fitting ? { places: fitting.places.map(box) } : {}),
    ...(held ? { floors: design.floors } : {}),
    ...(hovered && hovered.id !== selected?.id && !held
      ? { hovered: box(hovered) }
      : {}),
    ...(selected && !held ? { selected: box(selected) } : {}),
    ...(held?.from ? { from: box(held.from) } : {}),
    ...(preview && held
      ? {
          held: {
            boxes: preview.pieces.map((p) => ({
              ...box(p),
              front: frontOf(p),
            })),
            label: `${nameText(design.name(held.what))} fits here`,
            ...(preview.why
              ? { why: said(design, preview.why, design.name(held.what)) }
              : {}),
          },
        }
      : {}),
  };
}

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
  if (held)
    return {
      name: design.name(held.what),
      detail: held.from
        ? "Click where it should stand"
        : "Click where it should stand. The next click adds one more",
      held: true,
      actions: [
        {
          id: "turn",
          label: "Turn",
          icon: "rotate-cw",
          hint: "R",
          run: act(() => design.turnHeld()),
        },
        {
          id: "stop",
          label: "Put away",
          icon: "close",
          hint: "Esc",
          run: act(design.drop),
        },
      ],
    };
  if (!selected) return undefined;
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
  const inside = selected.kind === "part" || selected.kind === "furniture";
  return {
    name: selected.name,
    detail: roomAt(design, selected) ?? "On the hull",
    actions: [
      ...(inside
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
      // Nothing could go back to an empty place on the hull yet.
      ...(inside
        ? [
            {
              id: "out",
              label: "Take out",
              icon: "remove" as const,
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
