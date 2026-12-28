import { weaponLevel } from "@sidereal/content/material-grades";
import { gradeMark, stockId } from "@sidereal/content/material-stock";
/** One description of any factory machine, for the shared machine window. It is
 * read from the factory rules. A field the caller cannot supply stays undefined
 * and is left out of the window; it is never shown as zero. */
import {
  FACILITY_NAMES,
  FACTORY_PROFILES,
  machineLayout,
  goesToFreight,
  transportFor,
  machineName,
  type MachineSize,
} from "@sidereal/content/factory";
import {
  besideProduct,
  FACILITIES,
  madeIn,
  type Facility,
  type Product,
} from "@sidereal/content/industry-core";
import {
  batchSeconds,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import {
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import { shipPart } from "@sidereal/content/ship-part-items";
import { shopGoods, type ShopGoods } from "@sidereal/content/station-shops";
import {
  manualRoom,
  type Link,
  type Plant,
  type Services,
  type Transport,
} from "@sidereal/sim/factory";
import { recipeOf } from "@sidereal/sim/factory-floor";
import type { SlotStack } from "../slot-grid";
import { describeStop, inSentence, lengthText } from "./status";

export type MachineState =
  | "off"
  | "idle"
  | "paused"
  | "working"
  | "starved"
  | "full"
  | "power"
  | "cooling"
  | "fuel"
  | "damaged"
  | "locked";
/** What one second of the factory rules returned for a machine. */
export type PlantStatus =
  | "working"
  | "completed"
  | "blocked"
  | "starved"
  | "power"
  | "cooling"
  | "fuel"
  | "damaged"
  /** Its order is paused, or there is none. */
  | "paused"
  | "idle";

export interface MachineItem {
  readonly id: string;
  readonly name: string;
  readonly via: Transport;
  /** Nobody carries it: it goes to the Freight exchange. */
  readonly freight?: boolean;
}
export interface MachineStock {
  readonly item: MachineItem;
  /** In the machine's buffer or slot. */
  readonly count: number;
  /** Used, or made, by one batch. */
  readonly batch: number;
  /** Small machines only: already taken out of the slot for the next batch. */
  readonly staged: number;
  /** How many more a person can put into a small machine. */
  readonly room?: number;
}
export type LinkState = "moving" | "empty" | "held" | "broken";
export interface MachineLink {
  /** Port name in the machine layout, for example `solid_in_2`. */
  readonly port: string;
  /** Usually one. A belt can carry mixed goods. */
  readonly items: readonly MachineItem[];
  readonly via: Transport;
  /** `held`: the far end has no room. `empty`: nothing left to send. */
  readonly state: LinkState;
  /** The machine or store at the other end. */
  readonly other: {
    readonly id: string;
    readonly name: string;
    /** People fill it. A machine at the other end has to make the goods. */
    readonly crate?: boolean;
  };
}
export interface MachinePortView {
  readonly name: string;
  readonly kind: "solid" | "fluid";
  readonly direction: "in" | "out";
  readonly lane: number;
  readonly link?: MachineLink;
}
export interface MachineService {
  readonly kind: "power" | "cooling" | "fuel";
  readonly needKw: number;
  readonly gotKw?: number;
  readonly connected?: boolean;
  /** Aboard a ship nothing is unplugged: the ship itself gives none. */
  readonly aboard?: boolean;
}
export interface MachineOrder {
  readonly grid?: {
    readonly reason: string;
    readonly seconds: number;
    readonly running: boolean;
  };
  readonly batches: number;
  /** Goes on until somebody stops it; `batches` counts for nothing then. */
  readonly endless?: boolean;
  /** Batches made so far; of an order that has ended, all it made. */
  readonly done: number;
  /** Started and not finished. Before that, `batches` is only what is chosen. */
  readonly active: boolean;
  readonly paused?: boolean;
  /** Most batches the loaded stock and free output allow. */
  readonly limit?: number;
}
/** One second of production. A missing second is null, not zero. */
export interface MachineSample {
  readonly made: number | null;
  readonly powerKw?: number | null;
}
export interface MachineStop {
  readonly title: string;
  /** What the player can do about it. */
  readonly advice: string;
  readonly tone: "warning" | "danger" | "primary";
  readonly action?: "load" | "unload" | "collect" | "refuel";
}
/** Something in the bag. `scrap` is what a recycler gets out of it: it goes in as that much of the
 * named goods, and is gone. */
export interface CarriedStack extends SlotStack {
  readonly name?: string;
  readonly scrap?: { readonly id: string; readonly units: number };
  /** Waits at the Freight exchange of the station. */
  readonly exchange?: boolean;
}
export interface MachineView {
  readonly fuelSource?: string;
  readonly id: string;
  readonly facility: Facility;
  readonly size: MachineSize;
  readonly name: string;
  readonly process: string;
  readonly state: MachineState;
  readonly stop?: MachineStop;
  readonly product: Product;
  readonly recipes: readonly Product[];
  readonly itemOf: (id: string) => MachineItem;
  /** Seconds for one batch, and how much of the running one is left. */
  readonly seconds: number;
  readonly remainingMs?: number;
  readonly inputs: readonly MachineStock[];
  readonly output: MachineStock;
  /** What comes out beside it in a machine with a second outlet. */
  readonly beside: readonly MachineStock[];
  /** Goods in the output that are not what it makes now. */
  readonly leftover?: MachineStock;
  readonly buffer: {
    readonly capacity: number;
    readonly input: number;
    readonly output: number;
  };
  /** What sits in a small machine's input slot. */
  readonly loaded?: MachineStock;
  /** A small machine has laid goods of a recipe with several parts aside. */
  readonly aside?: boolean;
  readonly deposit?: { readonly remaining: number };
  /** A small machine has one belt each way at most, beside its hand slots. */
  readonly ports: readonly MachinePortView[];
  /** False when the caller did not say what the ports connect to. */
  readonly linked: boolean;
  readonly mixedBelts?: boolean;
  readonly services: readonly MachineService[];
  readonly on?: boolean;
  /** Stands in a ship, whose reactors or berth feed it. */
  readonly aboard?: boolean;
  /** Whoever reads this may not open the crates of the line. */
  readonly cratesShut?: boolean;
  readonly order?: MachineOrder;
  readonly history?: readonly MachineSample[];
  /** Carried stacks that fit this recipe, for hand loading. */
  readonly carried?: readonly CarriedStack[];
  /** `carried` counts what lies in the crates of the room as well. */
  readonly crates?: boolean;
  /** Of a machine of a station: `carried` counts what waits at the Freight exchange as well. */
  readonly exchange?: boolean;
  /** Everything carried, to tell which other recipes are ready. */
  readonly bag?: readonly SlotStack[];
  readonly pending?: string;
  readonly gradeHint?: string;
  readonly makerLevel?: number;
  readonly refused?: string;
  /** How long goods may lie in a machine that other people wait for. */
  readonly keeps?: string;
  /** What somebody who does not own the machine may do with it, and who may do the rest. */
  readonly guest?: string;
}

export interface MachineSnapshot {
  readonly stationFuel?: import("@sidereal/sim/factory-floor").FloorState["fuel"];
  readonly id: string;
  readonly plant: Plant;
  readonly catalog: ReadonlyMap<string, Product>;
  readonly name?: string;
  /** Result of the machine's last second. Without it the view works out what the
   * rules would report from the stock and the running job. */
  readonly status?: PlantStatus;
  /** Milliseconds since that second, so the countdown moves between two reports. */
  readonly elapsedMs?: number;
  /** Measured at the machine's taps. */
  readonly supplied?: Partial<Services>;
  readonly taps?: {
    readonly power: boolean;
    readonly coolant: boolean;
    readonly fuel: boolean;
  };
  readonly links?: readonly MachineLink[];
  /** One belt may carry several goods, so belt inputs do not limit a recipe. */
  readonly mixedBelts?: boolean;
  readonly on?: boolean;
  readonly aboard?: boolean;
  readonly cratesShut?: boolean;
  readonly damaged?: boolean;
  readonly access?: boolean;
  /** What it can make where it stands. Without it, all that its kind can. */
  readonly recipes?: readonly Product[];
  readonly order?: MachineOrder;
  readonly history?: readonly MachineSample[];
  /** Every stack the player carries, or what lies in the crate that feeds it. */
  readonly carried?: readonly CarriedStack[];
  readonly crates?: boolean;
  readonly exchange?: boolean;
  readonly pending?: string;
  readonly gradeHint?: string;
  readonly makerLevel?: number;
  readonly refused?: string;
  /** How long goods may lie in a machine that other people wait for. */
  readonly keeps?: string;
  /** What somebody who does not own the machine may do with it, and who may do the rest. */
  readonly guest?: string;
}

/** What the player may do. The window leaves out the control for a missing action,
 * and the server decides whether each one succeeds. */
export interface MachineActions {
  readonly grid?: {
    readonly batches: number;
    readonly limit: number;
    readonly start: (all: boolean) => void;
  };
  readonly refuel?: () => void;
  readonly choose?: (productId: string) => void;
  readonly load?: (stack: CarriedStack) => void;
  readonly unload?: () => void;
  readonly collect?: () => void;
  /** A player station stores heavy output on its own cargo grid. */
  readonly toGrid?: () => void;
  /** Send what it made to the Freight exchange of the station, however heavy it is. */
  readonly toExchange?: () => void;
  readonly setOn?: (on: boolean) => void;
  readonly setBatches?: (batches: number) => void;
  /** Offers to go on until somebody stops it. */
  readonly setEndless?: (endless: boolean) => void;
  readonly start?: () => void;
  readonly pause?: (paused: boolean) => void;
  /** Stop the order and return its materials. */
  readonly cancel?: () => void;
  /** Stop the order once the batch in the machine is finished. */
  readonly stop?: () => void;
  readonly dismissRefusal?: () => void;
  /** Open what lies in it as a storage. */
  readonly openStorage?: () => void;
  /** Show the machines and belts this one is linked to. */
  readonly showLine?: () => void;
}

export { FACILITY_NAMES, machineName };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const total = (bin: Readonly<Record<string, number>>) =>
  Object.values(bin).reduce((sum, n) => sum + n, 0);
const readable = (id: string) =>
  capital(id.replace(/^[a-z]+:/, "").replaceAll("-", " "));
/** One kind of goods as the windows name it, also when no product is known. */
export function productItem(
  catalog: ReadonlyMap<string, Product>,
  id: string,
): MachineItem {
  const p = catalog.get(stockId(id));
  return {
    id,
    name: p ? productName({ ...p, id }) : readable(stockId(id)) + gradeMark(id),
    via: p ? transportFor(p) : "belt",
    ...(p && goesToFreight(p) && { freight: true }),
  };
}
/** Goods have the name they have in the bag. The catalogue writes "Iron Ingot"; screens
 * write "Iron ingot". A gun keeps its own. */
function weaponMark(p: Product, makerLevel?: number) {
  const id = p.id.slice("item:".length);
  if (!isInventoryItem(id) || inventoryDefinition(id).category !== "weapon")
    return "";
  const grade = p.recipe?.id.startsWith("workshop/weapon/")
    ? Number(p.recipe.id.split("/")[2])
    : 1;
  return (
    " · G" +
    grade +
    (makerLevel ? " · level " : " · level ≤ ") +
    weaponLevel(makerLevel ?? 999, grade)
  );
}
export const productName = (p: Product, makerLevel?: number) =>
  p.id.startsWith("item:")
    ? p.name + weaponMark(p, makerLevel)
    : capital(
        inSentence(
          isInventoryItem(stockId(p.id))
            ? inventoryDefinition(stockId(p.id)).name
            : p.name,
        ),
      ) +
      gradeMark(p.id) +
      (p.recipe?.id.startsWith("workshop/refine/")
        ? " · Refine"
        : p.recipe?.id.startsWith("workshop/accept/")
          ? " · Use better stock"
          : "");
const GROUP_OF: Readonly<Partial<Record<ShopGoods, string>>> = {
  sidearm: "Guns",
  rifle: "Guns",
  close: "Guns",
  heavy: "Guns",
  "gun-part": "Guns",
  melee: "Melee and thrown",
  thrown: "Melee and thrown",
  ammo: "Ammunition",
  armour: "Armour",
  clothing: "Clothes",
  eva: "Space suits",
  bag: "Bags and packs",
  medical: "Medicine",
  tool: "Tools",
  utility: "Tools",
  canister: "Tools",
  food: "Food and drink",
  drink: "Food and drink",
  repair: "Repair parts",
  "ship-ammo": "Ship parts",
};
/** Hundreds of pieces of armour, so each place on the body is a kind of its own. */
const ARMOUR_GROUPS: Readonly<Record<string, string>> = {
  helmet: "Helmets",
  visor: "Visors",
  chest: "Chest armour",
  shoulders: "Shoulder armour",
  gloves: "Gloves",
  belt: "Belts",
  legs: "Leg armour",
  boots: "Boots",
};
/** In the order of the list. */
export const PRODUCT_GROUPS: readonly string[] = [
  ...new Set([
    "Materials",
    ...Object.values(GROUP_OF).filter((name) => name !== "Armour"),
    "Armour",
    ...Object.values(ARMOUR_GROUPS),
  ]),
];
/** Which part of a long recipe list something is in. */
export function productGroup({ id }: Pick<Product, "id">): string {
  if (shipPart(id) || shipPart("part." + id)) return "Ship parts";
  const item = id.replace(/^item:/, "");
  const d = isInventoryItem(item) ? inventoryDefinition(item) : undefined;
  const goods = d && shopGoods(d);
  if (goods === "armour") return ARMOUR_GROUPS[d?.equipSlot ?? ""] ?? "Armour";
  return (goods && GROUP_OF[goods]) || "Materials";
}
const STATE_OF: Readonly<Record<PlantStatus, MachineState>> = {
  working: "working",
  completed: "working",
  blocked: "full",
  starved: "starved",
  power: "power",
  cooling: "cooling",
  fuel: "fuel",
  damaged: "damaged",
  paused: "paused",
  idle: "idle",
};

/** Read a machine for the window. Pure: the same snapshot gives the same view. */
export function machineView(s: MachineSnapshot): MachineView {
  const { plant, catalog } = s;
  const { facility, size } = plant;
  const target = plant.work ?? catalog.get(plant.target);
  if (!target) throw Error("Unknown product " + plant.target);
  const product = madeIn(target, facility);
  const { process } = FACTORY_PROFILES[facility];
  const profile = machineNumbers(facility);
  const { powerKw } = profile;
  const recipe = product.recipe;
  const small = size === "sm";
  const itemOf = (id: string) => {
    const item = productItem(catalog, id);
    if (id === product.id && id.startsWith("item:"))
      return { ...item, name: productName(product, s.makerLevel) };
    return item;
  };
  const stock = (id: string, count: number, batch: number, staged = 0) => ({
    item: itemOf(id),
    count,
    batch,
    staged,
  });
  const inputs = Object.entries(recipe?.inputs ?? {}).map(([id, n]) => ({
    ...stock(id, plant.input[id] ?? 0, n, plant.staged?.inputs[id] ?? 0),
    room: small ? manualRoom(plant, recipe!.inputs, id) : 0,
  }));
  const beside = besideProduct(recipe, size).map(([id, n]) =>
    stock(id, plant.output[id] ?? 0, n),
  );
  const other = Object.keys(plant.output).find(
    (id) =>
      id !== product.id &&
      plant.output[id] > 0 &&
      !beside.some(({ item }) => item.id === id),
  );
  const aside = total(plant.staged?.inputs ?? {});
  const inSlot = small
    ? Object.keys(plant.input).find((id) => plant.input[id] > 0)
    : undefined;
  const ports = machineLayout(facility, size).ports.flatMap((p) =>
    p.kind === "solid" || p.kind === "fluid"
      ? [
          {
            name: p.name,
            kind: p.kind,
            direction: p.direction,
            lane: Number(p.name.match(/_(\d+)$/)?.[1] ?? 1),
            link: s.links?.find((l) => l.port === p.name),
          },
        ]
      : [],
  );
  const service = (
    kind: MachineService["kind"],
    needKw: number,
    gotKw?: number,
    connected?: boolean,
  ) => (needKw ? [{ kind, needKw, gotKw, connected, aboard: s.aboard }] : []);
  const output = plant.output[product.id] ?? 0;
  const held = total(plant.output);
  const running = !!plant.job;
  // Before it has run, say what the rules would say: output first, then input.
  const expected: PlantStatus | undefined = running
    ? "working"
    : (small && held > 0 && !output) ||
        held + (recipe?.output ?? 1) > profile.bufferUnits
      ? "blocked"
      : (
            recipe
              ? inputs.some((i) => i.count + i.staged < i.batch)
              : !plant.deposit?.remaining
          )
        ? "starved"
        : undefined;
  const status = s.status ?? expected;
  const state: MachineState =
    s.access === false
      ? "locked"
      : s.damaged
        ? "damaged"
        : s.on === false
          ? "off"
          : s.order?.active && s.order.paused
            ? "paused"
            : status
              ? STATE_OF[status]
              : "idle";
  const tank = s.stationFuel;
  const duration =
    tank && profile.fuelKw
      ? lengthText(Math.floor(tank.remaining / (tank.perKj * profile.fuelKw)))
      : "";
  const view: MachineView = {
    fuelSource: !profile.fuelKw
      ? undefined
      : tank
        ? `Station tank · ${(tank.remaining / 1e6).toFixed(2)} L · ${duration} at ${profile.fuelKw} kW`
        : s.aboard === false
          ? "Fuel supplied by the station"
          : undefined,
    id: s.id,
    facility,
    size,
    name: s.name ?? machineName(facility, size),
    process,
    state,
    product,
    recipes:
      s.recipes ??
      [...catalog.values()]
        .map((p) => madeIn(p, facility))
        .filter((p) => (p.recipe?.facility ?? "extractor") === facility),
    itemOf,
    seconds: batchSeconds(
      recipe ?? { facility, seconds: FACILITIES[facility][1] },
    ),
    remainingMs:
      plant.job &&
      Math.max(
        1,
        plant.job.remainingMs -
          (state === "working"
            ? Math.max(0, Math.min(1000, s.elapsedMs ?? 0))
            : 0),
      ),
    inputs,
    output: stock(product.id, output, recipe?.output ?? 1),
    beside,
    leftover: other ? stock(other, plant.output[other], 0) : undefined,
    buffer: {
      capacity: profile.bufferUnits,
      input: total(plant.input) + aside,
      output: held,
    },
    aside: aside > 0,
    loaded: inSlot
      ? stock(inSlot, plant.input[inSlot], recipe?.inputs[inSlot] ?? 0)
      : undefined,
    deposit: plant.deposit && { remaining: plant.deposit.remaining },
    ports,
    linked: s.links !== undefined,
    mixedBelts: s.mixedBelts,
    services: [
      ...service("power", powerKw, s.supplied?.powerKj, s.taps?.power),
      ...service(
        "cooling",
        profile.heatKw,
        s.supplied?.coolingKj,
        s.taps?.coolant,
      ),
      ...service(
        "fuel",
        profile.fuelKw,
        tank
          ? Math.min(profile.fuelKw, Math.floor(tank.remaining / tank.perKj))
          : s.supplied?.fuelKj,
        s.taps?.fuel,
      ),
    ],
    on: s.on,
    aboard: s.aboard,
    cratesShut: s.cratesShut,
    order: s.order,
    history: s.history,
    carried: s.carried?.filter(
      (i) => recipe?.inputs[i.scrap?.id ?? i.definitionId],
    ),
    crates: s.crates,
    exchange: s.exchange,
    bag: s.carried,
    pending: s.pending,
    refused: s.refused,
    gradeHint: s.gradeHint,
    makerLevel: s.makerLevel,
    keeps: s.keeps,
    guest: s.guest,
  };
  if (state === "fuel" && tank)
    return {
      ...view,
      stop: {
        title: "Station tank empty",
        advice:
          "Bring a quantum fuel canister here and fill the tank to resume.",
        tone: "warning",
        action: "refuel",
      },
    };
  return { ...view, stop: describeStop(view) };
}

/** 0 to 1 through the running batch. */
export const machineProgress = (v: MachineView) =>
  v.remainingMs === undefined
    ? 0
    : Math.max(0, Math.min(1, 1 - v.remainingMs / (v.seconds * 1000)));

/** Units made in the last 60 samples, or undefined without a full record. */
export function madeLastMinute(v: MachineView) {
  const last = v.history?.slice(-60);
  if (!last?.length || last.some((x) => x.made === null)) return undefined;
  return last.reduce((sum, x) => sum + (x.made ?? 0), 0);
}

/** What the port of a linked machine carries right now, from the same factory
 * snapshot the rules use. A server that reports its own belts can send this instead. */
export function factoryLinks(
  id: string,
  plants: Readonly<Record<string, Plant>>,
  links: readonly Link[],
  catalog: ReadonlyMap<string, Product>,
  nameOf: (id: string) => string,
): MachineLink[] {
  return links.flatMap((link) => {
    if (link.from !== id && link.to !== id) return [];
    const out = link.from === id;
    const kind =
      link.via === "belt" || link.via === "gantry" ? "solid" : "fluid";
    const lane = (out ? link.fromLane : link.toLane) ?? link.lane ?? 0;
    const to = plants[link.to];
    const need = recipeOf(catalog, to)?.inputs[link.product] ?? 0;
    const room =
      need > (to.input[link.product] ?? 0) &&
      total(to.input) < machineNumbers(to.facility).bufferUnits;
    const has = (plants[link.from].output[link.product] ?? 0) > 0;
    const product = catalog.get(stockId(link.product));
    return [
      {
        port: `${kind}_${out ? "out" : "in"}${lane ? "_" + (lane + 1) : ""}`,
        items: [
          {
            id: link.product,
            name: product
              ? productName({ ...product, id: link.product })
              : readable(stockId(link.product)) + gradeMark(link.product),
            via: link.via,
          },
        ],
        via: link.via,
        state: !room
          ? ("held" as const)
          : has
            ? ("moving" as const)
            : ("empty" as const),
        other: {
          id: out ? link.to : link.from,
          name: nameOf(out ? link.to : link.from),
        },
      },
    ];
  });
}

/** Why this size of machine cannot be connected for a product: each belt or pipe
 * port carries one product. Undefined when it can. */
/** The line at one of the machine's ports that carries this item. */
export const linkFor = (
  v: Pick<MachineView, "ports">,
  direction: "in" | "out",
  id: string,
) =>
  v.ports.find(
    (p) =>
      p.direction === direction && p.link?.items.some((item) => item.id === id),
  )?.link;

/** A small machine with a belt on this side. Others always have belts. */
export const handFed = (v: MachineView, direction: "in" | "out") =>
  v.size === "sm" && !v.ports.some((p) => p.direction === direction && p.link);

export function connectionLimit(
  v: Pick<MachineView, "size" | "ports" | "itemOf" | "mixedBelts">,
  product: Product,
) {
  if (v.size === "sm") return undefined;
  const count = { solid: 0, fluid: 0 };
  for (const id of Object.keys(product.recipe?.inputs ?? {})) {
    const { via } = v.itemOf(id);
    count[via === "liquid" || via === "gas" ? "fluid" : "solid"]++;
  }
  for (const kind of ["solid", "fluid"] as const) {
    const has = v.ports.filter(
      (p) => p.kind === kind && p.direction === "in",
    ).length;
    const line = kind === "solid" ? "belt" : "pipe";
    const needs =
      kind === "solid" && v.mixedBelts ? Math.min(1, count[kind]) : count[kind];
    if (needs > has)
      return `Needs ${needs} ${line} ${needs === 1 ? "input" : "inputs"}. This machine has ${has || "none"}.`;
  }
  return undefined;
}
