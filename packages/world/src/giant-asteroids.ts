/**
 * Giant asteroids that ships fly into (wiki `Design/Features/Proposed/Giant Asteroids`): handmade places,
 * put into the world by an operator. Nobody can cut or break one. The row is private. Everybody near sees
 * the outside; what is inside, and who is in there, goes only to those who are inside themselves or can
 * look in through the mouth.
 */
import { SenderError, table, t } from "spacetimedb/server";
import type { ProceduralFieldRock } from "@sidereal/content/system-map";
import {
  giantWalls,
  inHeart,
  looksIn,
  type GiantHeart,
  type GiantShell,
  type GiantWalls,
} from "@sidereal/sim/giant-asteroid";
import { packCells, unpackCells } from "@sidereal/sim/rock-pieces";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import type { RockForm } from "./rock-pieces";

export const giantAsteroid = table(
  {
    name: "giant_asteroid",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    /** Of a circle round all of it. */
    radius: t.f64(),
    /** `GiantShell`: what everybody may see. */
    shellJson: t.string(),
    /** `GiantHeart`: secret. */
    heartJson: t.string(),
    /** `giantWalls`, packed. Secret as well, for it shows the ways. */
    walls: t.string(),
    wallCells: t.u32(),
    /** `GiantContents`: what lies in it. Never told; one sees what is there. */
    contentsJson: t.string(),
    /** The ship that was laid in it. */
    derelictId: t.string(),
    /** By the number of a rock that is gone: when it comes back. */
    backJson: t.string(),
  },
);
export interface GiantRow {
  id: string;
  systemId: string;
  x: number;
  y: number;
  radius: number;
  shellJson: string;
  heartJson: string;
  walls: string;
  wallCells: number;
  contentsJson: string;
  derelictId: string;
  backJson: string;
}
export interface GiantReadDb {
  giantAsteroid?: {
    id: { find(id: string): GiantRow | null | undefined };
    by_system: { filter(systemId: string): Iterable<GiantRow> };
  };
}
type Spot = { x: number; y: number };

const PREFIX = "giant:";
export const isGiantId = (rockId: string) => rockId.startsWith(PREFIX);

export interface Giant {
  row: GiantRow;
  shell: GiantShell;
  heart: GiantHeart;
  walls: GiantWalls;
  /** For those who ask which rocks are in the way. It holds no ore. */
  rock: ProceduralFieldRock;
  form: RockForm;
}
const known = new Map<string, Giant>();
function giantOf(row: GiantRow): Giant {
  const old = known.get(row.id);
  if (
    old &&
    old.row.walls === row.walls &&
    old.row.heartJson === row.heartJson &&
    old.row.shellJson === row.shellJson &&
    old.row.x === row.x &&
    old.row.y === row.y &&
    old.row.systemId === row.systemId
  )
    return Object.assign(old, { row });
  const { id, x, y, radius, wallCells: n } = row,
    shell = JSON.parse(row.shellJson) as GiantShell,
    grid = { n, solid: new Uint8Array(n * n).fill(1) },
    left = unpackCells(row.walls, grid),
    giant: Giant = {
      ...{ row, shell },
      heart: JSON.parse(row.heartJson) as GiantHeart,
      walls: { radius, n, solid: left },
      rock: {
        ...{ id: PREFIX + id, fieldId: "", x, y, height: 0, radius },
        ...{ cellX: 0, cellY: 0, slot: 0, seed: shell.seed },
        ...{ sizeBucket: "large", veins: [] },
      },
      form: {
        ...{ frame: { x, y, radius }, grid, left },
        inFrame: (at) => ({ x: (at.x - x) / radius, y: (at.y - y) / radius }),
      },
    };
  if (known.size > 16) known.clear();
  known.set(id, giant);
  return giant;
}
export const giantsIn = (db: GiantReadDb, systemId: string): Giant[] =>
  [...(db.giantAsteroid?.by_system.filter(systemId) ?? [])].map(giantOf);
/** By the id that its rock has. */
export function giantById(db: GiantReadDb, rockId: string) {
  const row =
    isGiantId(rockId) && db.giantAsteroid?.id.find(rockId.slice(PREFIX.length));
  return row ? giantOf(row) : undefined;
}

/** Those that something `pad` wide on each side comes near to on a straight way. */
export function giantsAlong(
  db: GiantReadDb,
  systemId: string,
  from: Spot,
  to: Spot,
  pad: number,
) {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    far = dx * dx + dy * dy;
  return giantsIn(db, systemId).filter(({ row }) => {
    const x = row.x - from.x,
      y = row.y - from.y,
      t = far && Math.max(0, Math.min(1, (x * dx + y * dy) / far));
    return Math.hypot(x - t * dx, y - t * dy) <= pad + row.radius + 2;
  });
}
const within = ({ row }: Giant, at: Spot, more = 0) =>
    Math.hypot(at.x - row.x, at.y - row.y) < row.radius + more,
  own = ({ row }: Giant, at: Spot) => ({ x: at.x - row.x, y: at.y - row.y });
/** Is this place in the hidden part of it? */
export const isInside = (giant: Giant, at: Spot) =>
  within(giant, at) && inHeart(giant.shell, giant.heart, own(giant, at));
/** Can one look from here into the hidden part, through the mouth? */
const looks = (giant: Giant, at: Spot) =>
  within(giant, at, SPACE_DISCOVERY_RADIUS_METERS) &&
  looksIn(
    giant.shell,
    giant.walls,
    own(giant, at),
    SPACE_DISCOVERY_RADIUS_METERS,
  );
/** May somebody at this place know what is inside? */
const knows = (giant: Giant, at: Spot) =>
  isInside(giant, at) || looks(giant, at);
/**
 * What somebody at this place sees of others, as far as giant asteroids are concerned: from outside nobody
 * who is in one, and from inside nobody who is not, unless there is a free look through the mouth.
 * Undefined where there is no giant. `from` is asked only near one, for a view that knows it runs again at
 * every step of a flight. A scanner reaches `far`: rock hides from it as well.
 */
export function sightPastGiants(
  db: GiantReadDb,
  systemId: string,
  from: () => Spot,
  far = false,
): ((at: Spot) => boolean) | undefined {
  const giants = giantsIn(db, systemId);
  if (!giants.length) return;
  const inside = new Map<Giant, boolean>(),
    lookout = (giant: Giant) => {
      let here = inside.get(giant);
      if (here === undefined)
        inside.set(giant, (here = isInside(giant, from())));
      return here;
    };
  return (at) =>
    giants.every((giant) => {
      if (!far && !within(giant, at, SPACE_DISCOVERY_RADIUS_METERS))
        return true;
      const there = isInside(giant, at),
        here = lookout(giant);
      return there === here || looks(giant, here ? at : from());
    });
}

// ------------------------------------------------------------------- views

export const nearbyGiantProjection = t.row("NearbyGiantAsteroid", {
  id: t.string().primaryKey(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  radius: t.f64(),
  shellJson: t.string(),
  /** Empty for those who cannot look in. */
  heartJson: t.string(),
});
/** Those that can be seen from here, and the inside for those who may know it. */
export const nearbyGiants = (db: GiantReadDb, systemId: string, from: Spot) =>
  giantsIn(db, systemId).flatMap((giant) => {
    if (!within(giant, from, SPACE_DISCOVERY_RADIUS_METERS)) return [];
    const { id, x, y, radius, shellJson, heartJson } = giant.row;
    return [
      {
        ...{ id, systemId, x, y, radius, shellJson },
        heartJson: knows(giant, from) ? heartJson : "",
      },
    ];
  });

// ------------------------------------------------------------------- placing

const LIMITS = { leastM: 150, mostM: 900, spots: 64 } as const;
/** The row of a new one. It says what is wrong with a plan instead of placing half of it. */
export function giantAsRow(args: {
  id: string;
  systemId: string;
  x: number;
  y: number;
  shellJson: string;
  heartJson: string;
  contentsJson: string;
}): GiantRow {
  let shell: GiantShell, heart: GiantHeart;
  try {
    shell = JSON.parse(args.shellJson) as GiantShell;
    heart = JSON.parse(args.heartJson) as GiantHeart;
  } catch {
    throw new SenderError("The plan of the asteroid cannot be read");
  }
  const spots = [...(shell.mouth ?? []), ...(heart.hollows ?? []).flat()];
  if (
    !/^[a-z0-9-]{1,40}$/.test(args.id) ||
    !shell.body?.length ||
    !shell.mouth?.length ||
    !heart.hollows?.[0]?.length ||
    !Array.isArray(shell.dents) ||
    !Array.isArray(heart.seams) ||
    spots.length > LIMITS.spots ||
    ![args.x, args.y, heart.cut].every(Number.isFinite) ||
    !spots.every(({ x, y, r, up, down }) =>
      [x, y, r, up, down].every(Number.isFinite),
    )
  )
    throw new SenderError("The plan of the asteroid is not complete");
  const { radius, n, solid } = giantWalls(shell, heart);
  if (!(radius >= LIMITS.leastM && radius <= LIMITS.mostM))
    throw new SenderError("An asteroid is 300 m to 1,800 m wide");
  return {
    ...{ ...args, radius, walls: packCells(solid), wallCells: n },
    ...{ derelictId: "", backJson: "" },
  };
}
