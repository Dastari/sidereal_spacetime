import type {
  DesignerPartGroup,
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
import { prefabStats, type PrefabStats } from "@sidereal/content/ship-prefab";
import { materialCredits } from "@sidereal/content/ship-materials";
import { shipOrder } from "@sidereal/sim/ship-order";
import type { VesselPiece } from "@sidereal/sim/vessel-edit";
import { pieceHeight, type ShipDesign } from "./design";

export const credits = (n: number) => `${n.toLocaleString("en-US")} cr`;
/** What a part costs in the shops of this station now; undefined when nobody sells it. */
export type PartPrice = (componentId: string) => number | undefined;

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

/** Everything that goes into the ship, with its price. */
export function shelfGroups(
  design: ShipDesign,
  price: PartPrice,
  furniturePrice: (id: string) => number,
): DesignerPartGroup[] {
  const machines = design.catalog.list().flatMap((part) => {
    const cost = part.attach.includes("interior") ? price(part.id) : undefined;
    return cost === undefined
      ? []
      : [{ id: part.id, name: part.label, price: credits(cost) }];
  });
  return [
    { id: "machines", label: "Machines", icon: "reactor", parts: machines },
    {
      id: "furniture",
      label: "Furniture",
      icon: "seat",
      parts: CABIN_FURNITURE.filter(furniture).map(({ id, name }) => ({
        id,
        name,
        price: credits(furniturePrice(id)),
      })),
    },
  ];
}

/** Only what fits in the place of the chosen piece. */
export const swapGroups = (
  design: ShipDesign,
  price: PartPrice,
): DesignerPartGroup[] => [
  {
    id: "swap",
    label: "Fits in this place",
    icon: "refresh",
    parts: (design.swapping ?? []).map((id) => ({
      id,
      name: design.name(id),
      price: credits(price(id) ?? 0),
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

export function orderView(design: ShipDesign, price: PartPrice) {
  const order = shipOrder(design.original, design.ship, design.catalog);
  const isPart = (p: VesselPiece) => !!design.catalog.get(p.what);
  const prices: DesignerPriceLine[] = [];
  let total = 0;
  for (const { what, name, count } of counted(order.goesIn.filter(isPart))) {
    const cost = (price(what) ?? 0) * count;
    total += cost;
    prices.push({ label: name, price: credits(cost) });
  }
  // Rounded once, not for every chair.
  const material = Math.ceil(materialCredits(order.needs));
  if (material) {
    total += material;
    prices.push({
      label: "Material for furniture and walls",
      price: credits(material),
    });
  }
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
      after: isPart(p) ? "Your storage" : "Its material",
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
  return { order, prices, total, changes };
}

/** What the screen over the ship shows. */
export function worldView(
  design: ShipDesign,
  project: PlanProjection,
  hovered?: VesselPiece,
): DesignerWorldProps {
  const box = (p: VesselPiece) => ({
    rect: p.rect,
    z: [0, pieceHeight(p.what, design.catalog)] as const,
  });
  const { held, selected } = design,
    preview = design.preview();
  return {
    project,
    ...(held ? { floors: design.floors } : {}),
    ...(hovered && hovered.id !== selected?.id && !held
      ? { hovered: box(hovered) }
      : {}),
    ...(selected && !held ? { selected: box(selected) } : {}),
    ...(held?.from ? { from: box(held.from) } : {}),
    ...(preview && held
      ? {
          held: {
            boxes: preview.pieces.map(box),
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
  /** Machines and guns that can be bought. */
  offered: readonly string[],
  changed: () => void,
): ShipDesignerProps["piece"] {
  const act = (run: () => void) => () => {
    run();
    changed();
  };
  const { held, selected } = design;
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
        : "Nothing on sale fits in this place",
      actions: [
        {
          id: "stop",
          label: "Keep it",
          icon: "close",
          hint: "Esc",
          run: act(design.stopSwap),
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
              run: act(() => design.startSwap(selected.id, offered)),
            },
          ]),
      {
        id: "out",
        label: "Take out",
        icon: "remove",
        danger: true,
        run: act(() => void design.takeOut(selected.id)),
      },
    ],
  };
}

export const statsOf = (design: ShipDesign, ship = design.ship) =>
  prefabStats(ship, design.catalog);
