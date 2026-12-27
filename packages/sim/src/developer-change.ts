/**
 * What somebody may ask developer mode to change in the running world (#876). The client builds
 * these and the server reads them again from text: nothing in here is believed before it is checked.
 */
import { TECHNOLOGIES, type Technology } from "@sidereal/content/technology";
import type { Facility } from "@sidereal/content/industry-core";
import { readEconomyEdits, type EconomyEdit } from "./economy-edit";
import { isHandMachine, type HandTurns } from "./hand-machines";

export interface SpacePlace {
  readonly systemId: string;
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}
/** A place on the floor of a ship or station, in its own frame. */
export interface FloorPlace {
  readonly vesselId: string;
  readonly deck: number;
  readonly x: number;
  readonly y: number;
}
export const STATION_STAGE_NAMES = {
  off: "Nobody",
  testers: "Testers",
  public: "Everybody",
  found: "Whoever finds it",
} as const;
export type StationStage = keyof typeof STATION_STAGE_NAMES;
export type VesselKind = "ship" | "station";
export type JumpDriveTankKind = "medium" | "large";
export type VesselPlacementChoice =
  "move-to-spawn" | "move-to-storage" | "remove";

export interface DeveloperUnplacedOption {
  readonly value: VesselPlacementChoice;
  readonly label: string;
}

export interface DeveloperUnplacedItem {
  /** Key used in `placements[key]` to resolve this entry. */
  readonly key: string;
  readonly kind: "crew" | "item" | "crate" | "fitting";
  readonly id: string;
  readonly label: string;
  readonly reason: string;
  readonly options: readonly DeveloperUnplacedOption[];
}
export type DeveloperChange =
  | {
      readonly do: "move";
      readonly kind: VesselKind;
      readonly id: string;
      readonly to: SpacePlace;
    }
  | { readonly do: "stand"; readonly id: string; readonly to: FloorPlace }
  | {
      /** A small machine for everybody, on the floor of a station. */
      readonly do: "machine";
      /** The station. */
      readonly id: string;
      readonly facility: Facility;
      readonly technology?: Technology;
      readonly at: FloorPlace;
      readonly turns: HandTurns;
    }
  | {
      /** The small machine that stands there goes. */
      readonly do: "no-machine";
      readonly id: string;
      readonly at: FloorPlace;
    }
  | {
      readonly do: "make";
      readonly kind: VesselKind;
      /** Id of a ship design, or `plan@revision` of a station. */
      readonly design: string;
      readonly name: string;
      readonly to: SpacePlace;
    }
  | {
      readonly do: "copy";
      readonly kind: VesselKind;
      readonly id: string;
      readonly name: string;
      readonly to: SpacePlace;
    }
  | {
      readonly do: "design";
      readonly kind: VesselKind;
      readonly id: string;
      readonly design: string;
      /** Optional CAS check against live `constructionInstance.revision` or `stationPlanHost.revision`. */
      readonly expectedRevision?: number;
      /** Explicit disposition for each unplaced crew member, item, crate, or fitting. */
      readonly placements?: Readonly<Record<string, VesselPlacementChoice>>;
    }
  | {
      readonly do: "name";
      readonly kind: VesselKind;
      readonly id: string;
      readonly name: string;
    }
  | {
      readonly do: "stage";
      readonly id: string;
      readonly stage: StationStage;
    }
  | {
      readonly do: "remove";
      readonly kind: VesselKind;
      readonly id: string;
    }
  | {
      /** Everything of this kind that exists follows this published revision from now on. */
      readonly do: "revise";
      readonly kind: "item" | "weapon";
      readonly id: string;
      readonly revision: number;
    }
  | {
      /** Tester tool: fit, refuel or remove a large-ship jump drive (#248). */
      readonly do: "jump-drive";
      readonly id: string;
      readonly installed: boolean;
      readonly tank?: JumpDriveTankKind;
      readonly fuelL?: number;
    }
  | {
      /** The map of a star system becomes what this draft says. */
      readonly do: "map";
      readonly draftId: string;
      readonly revision: number;
    }
  | {
      /** Shut a shop of a station, or open it again. */
      readonly do: "shop";
      /** The station. */
      readonly id: string;
      readonly shopId: string;
      readonly open: boolean;
    }
  | {
      /** Everybody out, an alert, or all is well again. */
      readonly do: "station-state";
      /** The station. */
      readonly id: string;
      readonly level: "normal" | "alert" | "evacuation";
    }
  | {
      /** So many of these lie on their shelf from now on. */
      readonly do: "stock";
      /** The station. */
      readonly id: string;
      readonly shopId: string;
      readonly definitionId: string;
      readonly quality: string;
      readonly quantity: number;
    }
  | {
      /** Whether a station sends patrol ships against pirates, and how many are ready. */
      readonly do: "patrol";
      /** The station. */
      readonly id: string;
      readonly on: boolean;
      readonly ships: number;
    }
  | {
      /** Prices, shelves and supply of goods (`economy-edit.ts`), all at once. */
      readonly do: "economy";
      readonly edits: readonly EconomyEdit[];
      readonly reason?: string;
    }
  | {
      /** Money for a player, or away from them. */
      readonly do: "money";
      /** The character. */
      readonly id: string;
      readonly currency: string;
      /** Whole. Less than nothing: they lose it. */
      readonly amount: number;
    }
  | {
      readonly do: "gift";
      readonly id: string;
      readonly definitionId: string;
      readonly quantity: number;
    }
  | { readonly do: "undo"; readonly operationId: string };
/** The most that one change gives or takes. */
export const MONEY_MOST = 1e7;

/** What the shops of a station have now, for whoever designs them. */
export interface DeveloperShops {
  readonly stations: readonly {
    readonly id: string;
    readonly name: string;
    readonly planId: string;
    readonly planRevision: number;
    readonly shops: readonly DeveloperShop[];
    readonly patrol: DeveloperPatrol;
  }[];
}
/** The ships of a station that come when pirates threaten somebody near it. */
export interface DeveloperPatrol {
  readonly on: boolean;
  readonly ships: number;
  readonly most: number;
  /** `PatrolStage` of each one that is out. */
  readonly flying: readonly string[];
}
export interface DeveloperShop {
  readonly id: string;
  /** Not there: it has no door that could be shut, as the pumps at the berths. */
  readonly open?: boolean;
  readonly shelves: readonly {
    readonly definitionId: string;
    readonly quality: string;
    readonly quantity: number;
    /** A full shelf. */
    readonly full: number;
    /** The most that may lie there. */
    readonly most: number;
  }[];
}

export const VESSEL_NAME_MOST = 40;
/** As far as the maps of star systems reach. */
export const SPACE_MOST_M = 1e9;

const TWO_PI = Math.PI * 2;
/** Into (-half a turn, half a turn]. */
export function turnOf(heading: number) {
  const turn = heading - Math.round(heading / TWO_PI) * TWO_PI;
  return turn <= -Math.PI ? Math.PI : turn;
}

type Fields = Readonly<Record<string, unknown>>;
class Refused extends Error {}
const refuse = (what: string): never => {
  throw new Refused(what);
};
const text = (v: unknown, most: number, what: string) =>
  typeof v === "string" && v.length > 0 && v.length <= most
    ? v
    : refuse(`Invalid ${what}`);
const id = (v: unknown) => text(v, 160, "ID");
const name = (v: unknown) => {
  const given = text(v, 200, "name").replace(/\s+/g, " ").trim();
  if (given.length < 2 || given.length > VESSEL_NAME_MOST)
    refuse(`A name has 2 to ${VESSEL_NAME_MOST} characters`);
  if (/[\u0000-\u001f\u007f<>]/.test(given)) refuse("Invalid name");
  return given;
};
/** Throws the reason when it is no name for a ship, a station or a draft. */
export const readVesselName = name;
const number = (v: unknown, most: number) =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= most
    ? v
    : refuse("Invalid place");
const fields = (v: unknown): Fields =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Fields)
    : refuse("Invalid change");
const vessel = (v: unknown): VesselKind =>
  v === "ship" || v === "station" ? v : refuse("Invalid kind");
const space = (v: unknown): SpacePlace => {
  const at = fields(v);
  return {
    systemId: id(at.systemId),
    x: number(at.x, SPACE_MOST_M),
    y: number(at.y, SPACE_MOST_M),
    heading: turnOf(number(at.heading, 1e4)),
  };
};
const floor = (v: unknown): FloorPlace => {
  const at = fields(v),
    deck = number(at.deck, 64);
  if (!Number.isInteger(deck)) refuse("Invalid place");
  return {
    vesselId: id(at.vesselId),
    deck,
    x: number(at.x, 1e4),
    y: number(at.y, 1e4),
  };
};
const revisionOf = (v: unknown) => {
  const revision = number(v, 1e6);
  return Number.isInteger(revision) && revision > 0
    ? revision
    : refuse("Invalid revision");
};
const PLACEMENT_CHOICES = new Set<string>([
  "move-to-spawn",
  "move-to-storage",
  "remove",
]);
const placementsOf = (
  v: unknown,
): Readonly<Record<string, VesselPlacementChoice>> | undefined => {
  if (v === undefined) return undefined;
  const raw = fields(v);
  const keys = Object.keys(raw);
  if (keys.length > 128) refuse("Too many placement choices");
  const out: Record<string, VesselPlacementChoice> = {};
  for (const k of keys) {
    if (
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      !k.length ||
      k.length > 160
    )
      refuse("Invalid placement key");
    const choice = raw[k];
    if (typeof choice !== "string" || !PLACEMENT_CHOICES.has(choice))
      refuse("Invalid placement choice");
    out[k] = choice as VesselPlacementChoice;
  }
  return out;
};
const expectedRevisionOf = (v: unknown): number | undefined => {
  if (v === undefined) return undefined;
  const revision = number(v, 1e12);
  return Number.isInteger(revision) && revision > 0
    ? revision
    : refuse("Invalid expected revision");
};
const READ: Readonly<Record<string, (v: Fields) => DeveloperChange>> = {
  move: (v) => ({
    do: "move",
    kind: vessel(v.kind),
    id: id(v.id),
    to: space(v.to),
  }),
  stand: (v) => ({ do: "stand", id: id(v.id), to: floor(v.to) }),
  machine: (v) => ({
    ...{ do: "machine", id: id(v.id), at: floor(v.at) },
    ...(v.technology !== undefined && {
      technology: TECHNOLOGIES.includes(v.technology as Technology)
        ? (v.technology as Technology)
        : refuse("Invalid machine technology"),
    }),
    facility: isHandMachine(v.facility)
      ? v.facility
      : refuse("Invalid machine"),
    turns: [0, 1, 2, 3].includes(v.turns as number)
      ? (v.turns as HandTurns)
      : refuse("Invalid turn"),
  }),
  "no-machine": (v) => ({ do: "no-machine", id: id(v.id), at: floor(v.at) }),
  make: (v) => ({
    do: "make",
    kind: vessel(v.kind),
    design: id(v.design),
    name: name(v.name),
    to: space(v.to),
  }),
  copy: (v) => ({
    do: "copy",
    kind: vessel(v.kind),
    id: id(v.id),
    name: name(v.name),
    to: space(v.to),
  }),
  design: (v) => {
    const expectedRevision = expectedRevisionOf(v.expectedRevision);
    const placements = placementsOf(v.placements);
    return {
      do: "design",
      kind: vessel(v.kind),
      id: id(v.id),
      design: id(v.design),
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      ...(placements !== undefined ? { placements } : {}),
    };
  },
  name: (v) => ({
    do: "name",
    kind: vessel(v.kind),
    id: id(v.id),
    name: name(v.name),
  }),
  stage: (v) => ({
    do: "stage",
    id: id(v.id),
    stage: Object.hasOwn(STATION_STAGE_NAMES, String(v.stage))
      ? (v.stage as StationStage)
      : refuse("Invalid stage"),
  }),
  remove: (v) => ({ do: "remove", kind: vessel(v.kind), id: id(v.id) }),
  revise: (v) => ({
    do: "revise",
    kind:
      v.kind === "item" || v.kind === "weapon"
        ? v.kind
        : refuse("Invalid kind"),
    ...{ id: id(v.id), revision: revisionOf(v.revision) },
  }),
  map: (v) => ({
    do: "map",
    ...{ draftId: id(v.draftId), revision: revisionOf(v.revision) },
  }),
  "jump-drive": (v) => {
    const installed =
      typeof v.installed === "boolean"
        ? v.installed
        : refuse("Invalid jump drive state");
    const tank =
      v.tank === undefined
        ? undefined
        : v.tank === "medium" || v.tank === "large"
          ? v.tank
          : refuse("Invalid tank size");
    const fuelL =
      v.fuelL === undefined
        ? undefined
        : typeof v.fuelL === "number" &&
            Number.isFinite(v.fuelL) &&
            v.fuelL >= 0 &&
            v.fuelL <= 280
          ? v.fuelL
          : refuse("Invalid quantum fuel");
    return {
      do: "jump-drive",
      id: id(v.id),
      installed,
      ...(tank !== undefined ? { tank } : {}),
      ...(fuelL !== undefined ? { fuelL } : {}),
    };
  },
  shop: (v) => ({
    do: "shop",
    ...{ id: id(v.id), shopId: id(v.shopId) },
    open: typeof v.open === "boolean" ? v.open : refuse("Invalid shop"),
  }),
  "station-state": (v) => ({
    do: "station-state",
    id: id(v.id),
    level:
      v.level === "normal" || v.level === "alert" || v.level === "evacuation"
        ? v.level
        : refuse("Invalid state"),
  }),
  stock: (v) => {
    const quantity = number(v.quantity, 1e5);
    if (!Number.isInteger(quantity) || quantity < 0) refuse("Invalid amount");
    return {
      do: "stock",
      ...{ id: id(v.id), shopId: id(v.shopId) },
      ...{ definitionId: id(v.definitionId), quality: id(v.quality) },
      quantity,
    };
  },
  patrol: (v) => {
    const ships = number(v.ships, 100);
    if (!Number.isInteger(ships) || ships < 0) refuse("Invalid amount");
    return {
      do: "patrol",
      id: id(v.id),
      on: typeof v.on === "boolean" ? v.on : refuse("Invalid patrol"),
      ships,
    };
  },
  economy: (v) => {
    try {
      return {
        do: "economy",
        edits: readEconomyEdits(v.edits),
        ...(v.reason !== undefined && {
          reason: text(v.reason, 160, "reason").replace(/\s+/g, " ").trim(),
        }),
      };
    } catch (error) {
      return refuse((error as Error).message);
    }
  },
  gift: (v) => {
    const quantity = number(v.quantity, 0xffffffff);
    if (!Number.isInteger(quantity) || quantity < 1)
      refuse("Choose a positive whole quantity");
    return {
      do: "gift",
      id: id(v.id),
      definitionId: id(v.definitionId),
      quantity,
    };
  },
  money: (v) => {
    const amount = number(v.amount, MONEY_MOST);
    if (!Number.isInteger(amount) || !amount) refuse("Invalid amount");
    return { do: "money", id: id(v.id), currency: id(v.currency), amount };
  },
  undo: (v) => ({ do: "undo", operationId: id(v.operationId) }),
};
const CHANGE_MOST = 16_000;
/** The change, with nothing in it that was not asked for, or what is wrong with it. */
export function readDeveloperChange(
  json: string,
): DeveloperChange | { readonly wrong: string } {
  if (json.length > CHANGE_MOST) return { wrong: "The change is too long" };
  try {
    const value = fields(JSON.parse(json)),
      read = Object.hasOwn(READ, String(value.do))
        ? READ[String(value.do)]
        : undefined;
    return read ? read(value) : { wrong: "Unknown change" };
  } catch (error) {
    return {
      wrong: error instanceof Refused ? error.message : "Invalid change",
    };
  }
}

// ------------------------------------------------------------------ what the server answers

/** The answer to a trial run. The server did the whole change and took it back again. */
export interface DeveloperPlan {
  /** What will happen, in words. */
  readonly lines: readonly string[];
  /** What somebody loses or notices. With any of these the person has to agree first. */
  readonly warnings: readonly string[];
  /** Has to be ticked first, so that a zero too many does not slip through. */
  readonly sure?: string;
  /** Why it cannot be done. */
  readonly blocked?: string;
  /** What the answer rests on; the real run compares it. */
  readonly basis: string;
  /** Every item, crew member, crate, or fitting that has no automatic place in the new design. */
  readonly unplaced?: readonly DeveloperUnplacedItem[];
}
export interface DeveloperDone {
  readonly operationId: string;
  readonly micros: string;
  readonly by: string;
  readonly mine: boolean;
  readonly lines: readonly string[];
  /** The operation that this one took back. */
  readonly undoes?: string;
  readonly undone: boolean;
  /** A design or a definition was published. The world is as before, so there is nothing to take back. */
  readonly published?: boolean;
  /** What it was about; of a published design its kind of draft and the draft. */
  readonly kind?: string;
  readonly id?: string;
}
/** Newest first. The next change that Undo takes back, and the next that Redo brings again. */
export function undoAndRedo(history: readonly DeveloperDone[]) {
  const mine = history.filter((h) => h.mine && !h.published),
    known = new Map(mine.map((h) => [h.operationId, h]));
  /** An undo of an undo does the change again. */
  const takesBack = (h: DeveloperDone): boolean => {
    let back = false;
    for (let at: DeveloperDone | undefined = h; at?.undoes; back = !back)
      at = known.get(at.undoes);
    return back;
  };
  const standing = mine.filter((h) => !h.undone);
  const undo = standing.find((h) => !takesBack(h));
  // Something new after an undo ends the way forward, as in every editor.
  let redo: DeveloperDone | undefined;
  for (const h of standing) {
    if (takesBack(h)) redo = h;
    if (redo || !h.undoes) break;
  }
  return { undo, redo };
}
