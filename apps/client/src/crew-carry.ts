/**
 * A load in the arms: what the hints offer about it, and where it would stand. The server decides
 * all of it again.
 */
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { crateCentre, cargoGridHint } from "@sidereal/sim/station-cargo";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { DbConnection } from "@sidereal/net";
import type { CrewLoadState } from "@sidereal/render/crew/crew-load";
import {
  CARRY_REACH_M,
  crateFitsArms,
  isBulky,
  loadOf,
} from "@sidereal/sim/carry-load";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { boxAt, boxGapM, type TipObject, type TipOffer } from "./object-tip";
import { shipPlan } from "./grid-storage";
import { cratePlace } from "./tractor-beam-service";

/** A row of `visible_crew_carry`. */
export interface CrewCarryRow {
  characterId: string;
  kind: string;
  look: string;
  quantity: number;
  subjectId?: string;
  arms: number;
  startedMicros: bigint;
  massKg: number;
  pace: number;
}
export type CarryAction =
  | { action: "lift"; what: "crate" | "item"; id: string }
  | { action: "down" }
  | { action: "turn" }
  /** Into a rack, a shelf or a crate. */
  | { action: "in"; containerId: string };

const known = new WeakMap<CrewCarryRow, CrewLoadState & { pace: number }>();
/** Who has what in the arms, by character, in the form the renderer takes. */
export function loadsOf(rows: Iterable<CrewCarryRow>) {
  const out = new Map<string, CrewLoadState & { pace: number }>();
  for (const row of rows) {
    let load = known.get(row);
    if (!load) {
      const { look, pace } = row;
      known.set(
        row,
        (load = {
          kind: row.kind === "crate" ? "crate" : "item",
          look,
          pace,
          arms: row.arms === 1 ? 1 : 2,
          key: `${row.characterId}/${row.startedMicros}`,
          // Told only of the own load; that of others comes from where they took it up.
          ...(row.subjectId && { id: row.subjectId }),
        }),
      );
    }
    out.set(row.characterId, load);
  }
  return out;
}

const spokenName = ({ kind, look }: Pick<CrewCarryRow, "kind" | "look">) =>
  (kind === "crate"
    ? cargoContainerSpec(look)?.displayName
    : itemDefinitionOf({ definitionId: look })?.name) ?? "Load";
const weight = (kg: number) =>
  `${kg < 10 ? Math.round(kg * 10) / 10 : Math.round(kg)} kg`;

const lift = (
  name: string,
  what: "crate" | "item",
  id: string,
  distanceM: number,
): TipOffer => ({
  id: "lift",
  verb: "pick-up",
  label: "Lift",
  object: name,
  ...{ distanceM, reachM: CARRY_REACH_M },
  run: { kind: "carry", action: "lift", what, id },
});
/** A crate that two arms can hold. Shows weight or stack refusals before lifting when known. */
export function liftCrateOffers(
  crate: { id: string; label: string; sizeClass: string } | null | undefined,
  distanceM: number,
  options?: { contentsMassKg?: number; stackedAbove?: boolean },
): TipOffer[] {
  if (!crate || !crateFitsArms(crate.sizeClass)) return [];
  const spec = cargoContainerSpec(crate.sizeClass);
  let refusal: string | undefined;
  if (options?.stackedAbove) {
    refusal = "Take cargo on top first";
  } else if (options?.contentsMassKg !== undefined && spec) {
    const load = loadOf(spec.tareMassKg + options.contentsMassKg, true);
    if (typeof load === "string") refusal = load;
  }
  return [
    {
      ...lift(
        crate.label || spec?.displayName || "Crate",
        "crate",
        crate.id,
        distanceM,
      ),
      ...(refusal && { refusal }),
    },
  ];
}
/** Large goods on the floor go into the arms. What is too heavy says so. */
export function liftGoodsOffers(
  row: {
    id: string;
    definitionId: string;
    quantity: number;
    reachable: boolean;
  },
  distanceM: number,
): TipOffer[] {
  const d = itemDefinitionOf(row);
  if (!d || !isBulky(d)) return [];
  const load = loadOf(d.massKg * Math.max(1, row.quantity));
  return [
    {
      ...lift(d.name, "item", row.id, distanceM),
      blocked: !row.reachable,
      ...(typeof load === "string" && { refusal: load }),
    },
  ];
}

/** The body as the picture shows it: metres of the ship, and the way it looks, `atan2(dx, dy)`. */
export interface Bearing {
  x: number;
  y: number;
  facing: number;
}
const ahead = ({ x, y, facing }: Bearing, m: number) =>
  [x + Math.sin(facing) * m, y + Math.cos(facing) * m] as const;
/** From the middle of the body to the near side of what it puts down, metres. */
const CLEAR_M = 0.42;
/** Goods come down so far before the feet. */
const GOODS_M = 0.75;

/** The own load, if there is one. */
export const ownLoad = (db: DbConnection["db"], characterId?: string) =>
  characterId === undefined
    ? undefined
    : [...(db.visibleCrewCarry?.iter() ?? [])].find(
        (row) => row.characterId === characterId,
      );

/**
 * Where the own crate stands when it is put down now: the free half metres nearest to the place
 * before the body. The picture, the hint and the command all use this one place.
 */
export function crateLanding(
  db: DbConnection["db"],
  load: CrewCarryRow & { subjectId: string },
  deck: { shipId: string; deckId: string },
  body: Bearing,
  turns: number,
) {
  const spec = cargoContainerSpec(load.look);
  if (load.kind !== "crate" || !spec) return;
  const crate = {
    ...deck,
    ...{ id: load.subjectId, sizeClass: load.look, revision: 0n },
  };
  // Its long side across, as it is held.
  const across =
      Math.round((body.facing / Math.PI) * 2) +
      (shipPlan(db, deck.shipId)?.toPlan ? 1 : 0),
    depth = turns % 2 ? spec.footprintCellsX : spec.footprintCellsY,
    wish = ahead(body, CLEAR_M + depth / 2),
    at = (dx: number, dy: number) =>
      cratePlace(
        db,
        crate,
        [wish[0] + dx, wish[1] + dy],
        across + turns,
        CARRY_REACH_M,
      );
  const first = at(0, 0);
  if (!first?.refusal) return first;
  let best = first,
    gap = Infinity;
  for (const dx of [-0.5, 0, 0.5])
    for (const dy of [-0.5, 0, 0.5]) {
      if (!dx && !dy) continue;
      const place = at(dx, dy);
      if (!place || place.refusal) continue;
      const d = Math.hypot(
        place.centreM[0] - wish[0],
        place.centreM[1] - wish[1],
      );
      if (d < gap) [best, gap] = [place, d];
    }
  return best;
}
export type CrateLanding = NonNullable<ReturnType<typeof crateLanding>>;

/** A row about doors, lifts and buttons stays on the key while the arms are full. */
const PASSAGE = new Set(["door", "lift", "button", "board"]);
/** The own load as a thing beside the body: what can be done with it now. */
export function carriedTip(input: {
  load: CrewCarryRow;
  body: Bearing;
  landing?: CrateLanding;
  near: readonly TipObject[];
  space?: boolean;
  station?: StationPlan;
}): TipObject {
  const { load, body, landing, near } = input,
    name = spokenName(load),
    [x, y] = ahead(body, 0.45),
    offers: TipOffer[] = [
      {
        ...{
          id: "put-down",
          verb: input.space ? "crate" : "pick-up",
          distanceM: 0,
          reachM: 1,
        },
        label: input.space ? "Let go" : "Put down",
        object: name,
        spoken: `${input.space ? "Let go of" : "Put down"} ${name.toLowerCase()}`,
        ...(landing?.refusal && { refusal: landing.refusal }),
        run: { kind: "carry", action: "down" },
      },
    ];
  if (!input.space && load.kind === "crate") {
    // Station bays choose a free spot and orientation on their own.
    const spec = cargoContainerSpec(load.look);
    if (!input.station && spec && spec.footprintCellsX !== spec.footprintCellsY)
      offers.push({
        ...{ id: "turn-load", verb: "pick-up", distanceM: 0, reachM: 1 },
        label: "Turn",
        object: name,
        spoken: `Turn ${name.toLowerCase()}`,
        run: { kind: "carry", action: "turn" },
      });
  } else if (!input.space)
    offers.push(
      ...near
        .flatMap(({ name, box, offers }) =>
          offers.flatMap(({ run }) =>
            run.kind === "container"
              ? [{ id: run.id, name, gap: boxGapM(box, x, y) }]
              : [],
          ),
        )
        .sort((a, b) => a.gap - b.gap)
        .slice(0, 2)
        .map(({ id, name: into }): TipOffer => ({
          ...{ id: `put-in:${id}`, verb: "pick-up" },
          ...{ distanceM: 0, reachM: 1 },
          label: "Put into",
          object: into,
          spoken: `Put it into ${into.toLowerCase()}`,
          run: { kind: "carry", action: "in", containerId: id },
        })),
    );
  return {
    id: "own-load",
    name: load.quantity > 1 ? `${name} ×${load.quantity}` : name,
    note:
      weight(load.massKg) +
      (input.station
        ? " · " + cargoGridHint(input.station, body)
        : !input.space && load.arms === 2
          ? " · running drops it"
          : ""),
    box: boxAt(x, y, 0.3, 0.5, input.space ? 2 : 1.2),
    part: true,
    carried: true,
    held: !near.some(
      (thing) =>
        !thing.quiet &&
        boxGapM(thing.box, body.x, body.y) < 1 &&
        thing.offers.some(
          (o) => PASSAGE.has(o.verb) && !o.refusal && o.distanceM < o.reachM,
        ),
    ),
    offers,
  };
}

/** Only the carrier's own crates, on the same floor and clear of the lift. */
export function stationCrateTips(
  db: DbConnection["db"],
  plan: StationPlan,
  stationId: string,
  deck: number,
  at: { x: number; y: number },
): TipObject[] {
  const tips: TipObject[] = [];
  for (const row of db.ownStationCargo.iter()) {
    if (
      row.stationId !== stationId ||
      row.released ||
      !crateFitsArms(row.sizeClass)
    )
      continue;
    const bay = plan.cargoBays?.find((b) => b.id === row.bayId);
    if (!bay) continue;
    if (row.place === "store") {
      const room = plan.rooms.find((r) => r.id === bay.store.room);
      if (room?.deck !== deck) continue;
      const [a, b, c, d] = bay.store.rect;
      const x = Math.min(c, Math.max(a, at.x)),
        y = Math.min(d, Math.max(b, at.y));
      const distance = Math.hypot(x - at.x, y - at.y);
      if (distance <= CARRY_REACH_M)
        tips.push({
          id: `cargo:${row.containerId}`,
          name: row.label,
          box: boxAt(x, y),
          offers: [lift(row.label, "crate", row.containerId, distance)],
        });
    } else if (
      deck === stationDockDeck(plan) &&
      (row.place === "landing" || row.place === "quay")
    ) {
      const slot = db.visibleStationCargo.containerId.find(row.containerId);
      if (!slot) continue;
      const [x, y] = crateCentre({
        sizeClass: row.sizeClass,
        x: slot.slotX,
        y: slot.slotY,
        quarterTurns: slot.slotTurns,
      });
      const distance = Math.hypot(x - at.x, y - at.y);
      if (distance <= CARRY_REACH_M)
        tips.push({
          id: `cargo:${row.containerId}`,
          name: row.label,
          box: boxAt(x, y),
          offers: [lift(row.label, "crate", row.containerId, distance)],
        });
    }
  }
  return tips;
}

/** Sends what a hint offered. */
export async function carryCommand(
  c: DbConnection,
  command: CarryAction,
  body: Bearing,
  landing: CrateLanding | undefined,
) {
  if (command.action === "lift")
    return c.reducers.liftLoad({ kind: command.what, id: command.id });
  if (command.action === "turn") return;
  const [x, y] = landing
    ? [landing.row.x, landing.row.y]
    : ahead(body, GOODS_M);
  await c.reducers.putLoadDown({
    ...{ x, y },
    quarterTurns: landing?.row.quarterTurns ?? 0,
    containerId: command.action === "in" ? command.containerId : "",
  });
}

/**
 * The own load between two pictures: its turns, and where it would stand now. A place is worked
 * out again only after a step or a turn of the body.
 */
export function createCarry() {
  let turns = 0,
    of = "",
    key = "",
    place: CrateLanding | undefined;
  return {
    turn() {
      turns++;
    },
    landing(
      db: DbConnection["db"],
      load: Parameters<typeof crateLanding>[1] | undefined,
      deck: { shipId: string; deckId: string } | undefined,
      body: Bearing,
    ) {
      if (load?.kind !== "crate" || !deck) return undefined;
      const lift = String(load.startedMicros);
      if (lift !== of) [of, turns] = [lift, 0];
      const next = [
        ...[lift, turns, deck.deckId],
        ...[body.x, body.y, body.facing].map((n) => n.toFixed(1)),
        db.ownShipCargoContainers.count(),
      ].join("/");
      if (next !== key)
        [key, place] = [next, crateLanding(db, load, deck, body, turns)];
      return place;
    },
  };
}
