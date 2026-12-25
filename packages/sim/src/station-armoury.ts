/**
 * What a person can step up to in a station (#490): fixtures with the side they
 * are reached from, and the cases, racks, islands and figures of the armoury
 * with what is in each. Pure; the server checks a request with the same numbers
 * the client offers it by.
 */
import type { StationPlan, StationWing } from "@sidereal/content/station-plan";
import {
  armouryLooks,
  type ArmouryEntry,
  type ArmouryLook,
} from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { publicFactionName } from "@sidereal/content/faction-emblems";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import {
  UNIQUE_FACTIONS,
  type UniqueFaction,
} from "@sidereal/content/faction-uniques";
import {
  placedShopPieces,
  placesOn,
  type ShopPiece,
  type ShopPlace,
  type ShopSlot,
} from "@sidereal/content/station-shop-pieces";
import {
  canReachOnDeck,
  type DeckCollisionFrame,
} from "./construction-collision";
import {
  stationDeckId,
  stationFixtureSize,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

/** Free items belong to the developer station only, whoever builds an armoury elsewhere. */
const ARMOURY_PLANS: readonly string[] = ["keystone"];
export const ARMOURY_ROOM = "armoury";
/** From the body to the side of a case or a console. */
export const FIXTURE_REACH_M = 1.8;

export interface PlacedFixture {
  id: string;
  kind: string;
  room: string;
  deck: number;
  wing: StationWing;
  /** Centre and half its footprint, on the wing's grid. */
  at: readonly [number, number];
  half: readonly [number, number];
}
/** One thing on show, and what can be taken there. */
export interface ArmouryGood {
  /** The look, as the baked models are named. */
  id: string;
  name: string;
  entries: readonly ArmouryEntry[];
  /** Its share of the spot; "none" when there was no room to show it. */
  part: "all" | "left" | "right" | "none";
}
export type PlacedCrate = PlacedFixture & {
  label: string;
  goods: readonly (ArmouryGood & { place: ShopPlace })[];
  entries: readonly ArmouryEntry[];
};

export function placeFixture(
  plan: StationPlan,
  f: StationPlan["fixtures"][number],
  furnish?: StationFurnish,
): PlacedFixture {
  const size = stationFixtureSize(f);
  let half: [number, number];
  if (size) {
    const [w, d] = size;
    half = f.rotationDeg % 180 ? [d / 2, w / 2] : [w / 2, d / 2];
  } else {
    const blocker = (furnish?.blockers?.[f.room] ?? []).find(
      ([x, y]) => Math.hypot(x - f.at[0], y - f.at[1]) < 0.05,
    );
    if (blocker) {
      const [, , w, d, , turnDeg = 0] = blocker,
        turn = (turnDeg * Math.PI) / 180,
        c = Math.abs(Math.cos(turn)),
        s = Math.abs(Math.sin(turn));
      half = [(w * c + d * s) / 2, (w * s + d * c) / 2];
    } else {
      half = [0, 0];
    }
  }
  return {
    id: f.id,
    kind: f.kind,
    room: f.room,
    deck: f.deck,
    wing: plan.wings.find(({ id }) => id === f.wing)!,
    at: [f.at[0]!, f.at[1]!],
    half,
  };
}

/** The spot beside a fixture that somebody reaches for: just off its nearest
 * side, for the thing itself stands in the way of its middle. */
export function fixtureSide(f: PlacedFixture, x: number, y: number) {
  const from = stationToWing(f.wing, [x, y]);
  const near = from.map((v, i) => {
    const half = f.half[i]! + 0.05;
    return Math.max(f.at[i]! - half, Math.min(f.at[i]! + half, v));
  });
  const [sx, sy] = wingToStation(f.wing, [near[0]!, near[1]!]);
  return { deck: f.deck, x: sx, y: sy };
}

/** Shared standing reach and line-of-sight rule for station fixtures and racks,
 * used by both client prompt offers and server authorization checks. */
export function canReachStationFixture(
  frame: DeckCollisionFrame | undefined,
  stationId: string,
  place: { deck: number; x: number; y: number },
  fixture: PlacedFixture,
  reachM = FIXTURE_REACH_M,
): boolean {
  if (!frame || fixture.deck !== place.deck) return false;
  const side = fixtureSide(fixture, place.x, place.y);
  const deckId = stationDeckId(stationId, place.deck);
  return canReachOnDeck(
    frame,
    { shipId: stationId, deckId, position: [place.x, place.y] },
    { shipId: stationId, deckId, position: [side.x, side.y] },
    reachM,
  );
}

const hands = (goods: readonly ArmouryGood[]) => {
  const names = [...new Set(goods.map((g) => g.name))];
  return names.length > 2
    ? `${names[0]} and ${names.length - 1} more`
    : names.join(" and ");
};
/** Bays along a locker island, and how deep it is. */
const ISLAND_BAYS = 4;

/** Gun racks in this paint belong to the factions' Uniques. */
const UNIQUES_PAINT = "fit:dark";
/** Two columns of four guns lying on their side. They end below 1.9 m, where the
 * sign of the faction would hide them from the camera. The board leans back. */
const UNIQUES_SLOTS: readonly ShopSlot[] = [1.59, 1.29, 0.99, 0.69].flatMap(
  (heightM) =>
    [-0.465, 0.465].map((x) => ({
      at: [x, -0.14 + (heightM - 0.69) * 0.072] as [number, number],
      heightM,
      turnDeg: 0,
      box: [0.9, 0.29, 0.22] as [number, number, number],
      hold: "flat" as const,
    })),
);
export interface UniquesRack {
  piece: ShopPiece;
  /** Nobody yet: kept for a faction that is still to come. */
  faction?: UniqueFaction;
}
/** One rack for each faction, in the order of the furniture list. */
export function uniquesRacks(
  furnish: StationFurnish,
  room: string,
): UniquesRack[] {
  const painted = new Set(
    (furnish.rooms[room] ?? [])
      .filter(([name]) => name === "rack.gun")
      .flatMap((row, i) =>
        row[5] === UNIQUES_PAINT ? [`${room}/rack.gun-${i + 1}`] : [],
      ),
  );
  const factions = Object.keys(UNIQUE_FACTIONS) as UniqueFaction[];
  return placedShopPieces(furnish, room)
    .pieces.filter(({ id }) => painted.has(id))
    .map((piece, i) => ({ piece, faction: factions[i] }));
}
/** The biggest guns of a faction hang highest, where nothing stands before them. */
function hangUniques(
  racks: readonly UniquesRack[],
  looks: readonly ArmouryLook[],
) {
  const cells = ({ entries }: ArmouryLook) => {
    const d = inventoryDefinition(entries[0]!.items[0]!);
    return d ? d.width * d.height : 0;
  };
  const spots: { place: ShopPlace; goods: ArmouryGood[] }[] = [];
  const left = new Set(looks);
  const good = ({ id, name, entries }: ArmouryLook, part: "all" | "none") => ({
    id,
    name,
    entries,
    part,
  });
  for (const { piece, faction } of racks) {
    const places = placesOn(piece, UNIQUES_SLOTS);
    looks
      .filter((l) => l.faction === faction)
      .sort((a, b) => cells(b) - cells(a))
      .slice(0, places.length)
      .forEach((look, i) => {
        spots.push({ place: places[i]!, goods: [good(look, "all")] });
        left.delete(look);
      });
  }
  // Never lost: without a rack or a hook of its own, the last one takes it in.
  for (const look of left) spots.at(-1)?.goods.push(good(look, "none"));
  return spots;
}

/**
 * Give everything a place on the furniture of the armoury: one-of-a-kind guns
 * in cases of their own, other long guns on the racks, small things in the
 * islands, parts for guns and ships on the shelf, sets on figures, a faction's
 * Uniques on its own rack. When something new does not fit any more, the last place of its kind takes it in without showing it.
 */
export function stockArmoury(
  furnish: StationFurnish,
  room: string,
  looks: readonly ArmouryLook[] = armouryLooks(),
): { place: ShopPlace; goods: ArmouryGood[] }[] {
  const { places } = placedShopPieces(furnish, room),
    racksOfFactions = uniquesRacks(furnish, room),
    taken = new Set(racksOfFactions.map(({ piece }) => piece.id));
  const spots = places
    .filter(({ piece }) => !taken.has(piece))
    // The far side of an island shows nothing: the camera never looks there.
    .filter((p) => p.kind !== "island" || Math.abs(p.rotationDeg % 360) < 1)
    .map((place) => ({ place, goods: [] as ArmouryGood[] }));
  const of = (...kinds: ShopPlace["kind"][]) =>
    kinds.flatMap((kind) => spots.filter((s) => s.place.kind === kind));
  const put = (
    some: readonly ArmouryLook[],
    where: ReturnType<typeof of>,
    pairs = false,
  ) => {
    let i = 0;
    for (const look of some) {
      const { id, name, entries } = look;
      let spot = where[i];
      if (pairs && spot?.goods.length)
        // The second of a pair, or on to the next spot.
        if (look.wide || spot.goods.length > 1 || spot.goods[0]!.part === "all")
          spot = where[++i];
      const last = where.at(-1);
      if (!spot) {
        last?.goods.push({ id, name, entries, part: "none" });
        continue;
      }
      if (!pairs) i++;
      spot.goods.push({
        id,
        name,
        entries,
        part:
          !pairs || look.wide ? "all" : spot.goods.length ? "right" : "left",
      });
    }
  };
  const as = (kind: ArmouryLook["as"]) =>
    looks.filter((l) => l.as === kind && !l.faction);
  const long = as("long");
  const cases = of("wall-case"),
    racks = of("rack");
  const own = long.filter((l) => l.special).slice(0, cases.length);
  put(own, cases);
  // Racks first, then the cases that are left; the last ones lie in a locker.
  const others = long.filter((l) => !own.includes(l)),
    wall = [...racks, ...cases.slice(own.length)];
  put(others.slice(0, wall.length), wall);
  put(
    [
      ...as("small"),
      ...others.slice(wall.length).map((l) => ({ ...l, wide: true })),
    ],
    of("island"),
    true,
  );
  put(as("figure"), of("mannequin"));
  put(as("part"), of("shelf"));
  return [
    ...spots,
    ...hangUniques(
      racksOfFactions,
      looks.filter((l) => l.faction),
    ),
  ];
}

/** The furniture of the armoury that holds nothing yet. */
export function armourySpare(station: CompiledStation): ShopPiece[] {
  const { furnish } = station;
  if (!furnish?.rooms[ARMOURY_ROOM] || !ARMOURY_PLANS.includes(station.plan.id))
    return [];
  const used = new Set(
    [...armouryOf(station).values()].flatMap(({ goods }) =>
      goods.map(({ place }) => place.piece),
    ),
  );
  return placedShopPieces(furnish, ARMOURY_ROOM).pieces.filter(
    // The drones stand on the plinths.
    ({ id, kind }) => kind !== "plinth" && !used.has(id),
  );
}

const filled = new WeakMap<CompiledStation, Map<string, PlacedCrate>>();
/** Every place of the armoury somebody can step up to, with what is in it. */
export function armouryOf(station: CompiledStation) {
  const { plan, furnish } = station;
  let crates = filled.get(station);
  if (crates) return crates;
  crates = new Map();
  filled.set(station, crates);
  const room = plan.rooms.find(({ id }) => id === ARMOURY_ROOM);
  if (!furnish || !room || !ARMOURY_PLANS.includes(plan.id)) return crates;
  const wing = plan.wings.find(({ id }) => id === room.wing)!,
    pieces = new Map(
      placedShopPieces(furnish, room.id).pieces.map((p) => [p.id, p]),
    ),
    factions = new Map(
      uniquesRacks(furnish, room.id).map((r) => [r.piece.id, r.faction]),
    );
  for (const { place, goods } of stockArmoury(furnish, room.id)) {
    if (!goods.length) continue;
    const piece = pieces.get(place.piece)!,
      bay = place.kind === "island" ? (place.slot - 1) % ISLAND_BAYS : 0,
      id = place.kind === "island" ? `${piece.id}/bay-${bay + 1}` : piece.id;
    // A bay is reached from both sides, so it is as deep as the island.
    const [w, d] =
      place.kind === "island"
        ? [piece.size[0] / ISLAND_BAYS, piece.size[1]]
        : piece.size;
    const along = place.kind === "island" ? place.at[0] : piece.at[0],
      sideways = Math.abs(piece.rotationDeg % 180) === 90;
    const old = crates.get(id),
      faction = factions.get(piece.id);
    const all = [...(old?.goods ?? []), ...goods.map((g) => ({ ...g, place }))];
    crates.set(id, {
      id,
      kind: "armoury",
      room: room.id,
      deck: room.deck,
      wing,
      at: [along, piece.at[1]],
      half: sideways ? [d / 2, w / 2] : [w / 2, d / 2],
      label: faction ? `${publicFactionName(faction)} Uniques` : hands(all),
      goods: all,
      entries: all.flatMap((g) => g.entries),
    });
  }
  return crates;
}
