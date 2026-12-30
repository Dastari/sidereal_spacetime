/**
 * The star systems besides the first one (#248). They lie on the same map, so every place in them is an
 * ordinary place in metres. Nothing here is in the world until an operator opens the system
 * (`star-system.ts` in the world package). All figures are a proposal, not owner-approved, except that
 * the second system is wild and has no police.
 */
import type { AsteroidField, SystemMapDocument } from "./system-map";
import { SHARED_SYSTEM_SEED, SOLAR_SYSTEM } from "./shared-system";

export interface SystemBodySeed {
  id: string;
  key: string;
  name: string;
  kind: string;
  appearance: string;
  x: number;
  y: number;
  height: number;
  radius: number;
  massKg: number;
  seed: number;
  parentId: string | null;
  orbitRadius: number;
}
/** Ships that stop here get fuel, and the shop for rounds is open. */
export interface ServiceDepot {
  id: string;
  name: string;
  x: number;
  y: number;
  radiusM: number;
  /** The jump gate it stands at. It goes where the gate goes, see `depotOf`. */
  gateId?: string;
}
/** Who keeps order in a system: the Common Watch, or nobody. */
export type SystemLaw = "watch" | "wild";
export interface StarSystem {
  id: string;
  /** The word an operator types. */
  key: string;
  name: string;
  law: SystemLaw;
  bodies: readonly SystemBodySeed[];
  map: SystemMapDocument;
  depot: ServiceDepot;
  /** The way of the depot's supply ship, seen from the depot (m): where it leaves supercruise, and where
   * it stops and unloads. */
  supplyWay: { from: { x: number; y: number }; to: { x: number; y: number } };
  /** How the rocks of its fields look; it says nothing about what is in them. */
  rocks: "stone" | "ice";
  /** Where its jump gate stands, and which way ships fly in. They come out the other way round. */
  gate: { x: number; y: number; heading: number };
}

const planet = (
  row: Pick<
    SystemBodySeed,
    "id" | "key" | "name" | "appearance" | "x" | "y" | "radius" | "parentId"
  > & { orbitRadius: number },
): SystemBodySeed => ({
  ...row,
  kind: "planet",
  height: -49 - row.radius,
  massKg: 0,
  seed: 117,
});

const STAR = "a8c0cbf5-a9a7-59a3-91a4-46c6d1228570",
  ALISIO = "fedf9824-77b8-5159-a55d-c78a2ee4e336",
  GREGALE = "668cd1e1-3225-508d-b66c-2f0d2b63e5ca",
  HALNY = "b3183da3-6d64-5596-a0ef-5a99ca8feebc";
const BODIES: readonly SystemBodySeed[] = [
  {
    id: STAR,
    key: "acubens",
    name: "Acubens",
    kind: "star",
    appearance: "yellow-main-sequence-r013",
    x: 655_000_000,
    y: -459_000_000,
    height: -160,
    radius: 72,
    massKg: 0,
    seed: 3901,
    parentId: null,
    orbitRadius: 0,
  },
  planet({
    id: HALNY,
    key: "halny",
    name: "Halny",
    appearance: "volcanic-r023",
    x: 649_361_844,
    y: -461_052_121,
    radius: 24,
    parentId: STAR,
    orbitRadius: 6_000_000,
  }),
  planet({
    id: GREGALE,
    key: "gregale",
    name: "Gregale",
    appearance: "ice-r026",
    x: 648_427_398,
    y: -446_638_734,
    radius: 38,
    parentId: STAR,
    orbitRadius: 14_000_000,
  }),
  planet({
    id: "fe87ec21-94cf-5fec-8089-874a20044c77",
    key: "gregale-moon-1",
    name: "Gregale I",
    appearance: "ice-moon-1-r002",
    x: 648_699_330,
    y: -446_511_930,
    radius: 7,
    parentId: GREGALE,
    orbitRadius: 300_044,
  }),
  planet({
    id: ALISIO,
    key: "alisio",
    name: "Alisio",
    appearance: "crystal-r013",
    x: 673_840_497,
    y: -445_807_742,
    radius: 32,
    parentId: STAR,
    orbitRadius: 23_000_000,
  }),
  planet({
    id: "724402f6-3f4a-56a8-98ae-c7f3d013831d",
    key: "alisio-moon-1",
    name: "Alisio I",
    appearance: "crystal-moon-1-r010",
    x: 673_558_554,
    y: -445_910_361,
    radius: 6,
    parentId: ALISIO,
    orbitRadius: 300_037,
  }),
];
const near = (id: string, x: number, y: number) => {
  const body = BODIES.find((b) => b.id === id)!;
  return { x: body.x + x, y: body.y + y };
};
/** Ice rocks in the plane the ships fly in: they stop hulls and shots, and a laser reaches every one.
 * So far apart that a ship flies between them. Ice is in nearly all of them, and in a few the crystals
 * that fuel is made of (#1045); amounts are a proposal. */
const iceField = (
  id: string,
  name: string,
  at: { x: number; y: number },
  width: number,
  length: number,
  seed: number,
): AsteroidField => ({
  id,
  name,
  shape: "ellipse",
  procedural: true,
  ...at,
  height: -2,
  width,
  length,
  depth: 6,
  vertices: [],
  density: 50,
  edgeFalloff: 0.1,
  seed,
  minRadius: 5,
  maxRadius: 17,
  sizeDistribution: "uniform",
  resources: [],
  materials: [
    {
      materialId: "water-ice",
      chancePct: 90,
      richness: { small: 80, medium: 180, large: 380 },
    },
    {
      materialId: "phase-quartz",
      chancePct: 40,
      richness: { small: 8, medium: 18, large: 36 },
    },
  ],
  dangerLevel: 60,
  policeLevel: 0,
});
/** Ships come in from Bosona flying north, so they come out flying north, and go back in flying south. */
const GATE = { ...near(GREGALE, 70, -190), heading: Math.PI };

export const ACUBENS: StarSystem = {
  id: "3ad2d360-961a-5d83-8dd4-9ce340bca4be",
  key: "acubens",
  name: "Acubens",
  law: "wild",
  bodies: BODIES,
  map: {
    version: 1,
    id: "3ad2d360-961a-5d83-8dd4-9ce340bca4be",
    name: "Acubens system",
    center: { x: 655_000_000, y: -459_000_000, height: -160 },
    primaryStarId: STAR,
    radius: 40_000_000,
    feather: 1_000_000,
    backgroundId: "veil-expanse",
    bodies: BODIES.map(
      ({ id, name, kind, x, y, height, radius, parentId, ...look }) => ({
        ...{ id, name, kind, x, y, height, radius, parentId },
        appearance: look.appearance,
        seed: look.seed,
      }),
    ),
    fields: [
      iceField(
        "gregale-ice",
        "Gregale ice rocks",
        // North of the gate, where no way leads. None is within 500 m of it.
        near(GREGALE, 60, 900),
        3000,
        1200,
        248,
      ),
      iceField(
        "alisio-ice",
        "Alisio ice rocks",
        near(ALISIO, -400, 1100),
        2200,
        1500,
        1045,
      ),
    ],
  },
  depot: {
    id: "service:acubens-gate",
    name: "Acubens depot",
    x: GATE.x,
    y: GATE.y,
    radiusM: 250,
    gateId: "gate-bosona-from-acubens",
  },
  // From beyond the ice rocks, between them, to a place beside the way of the gate (#1441).
  supplyWay: { from: { x: 330, y: 3_800 }, to: { x: 150, y: 170 } },
  rocks: "ice",
  gate: GATE,
};

export const HOME_SYSTEM: string = SHARED_SYSTEM_SEED.systemId;
export const STAR_SYSTEMS: readonly StarSystem[] = [ACUBENS];
/** Until somebody decides otherwise (`world_system.law`). A new system has no police. */
export const firstLaw = (systemId: string): SystemLaw =>
  systemId === HOME_SYSTEM
    ? "watch"
    : (STAR_SYSTEMS.find(({ id }) => id === systemId)?.law ?? "wild");
export const rockLook = (systemId: string) =>
  STAR_SYSTEMS.find(({ id }) => id === systemId)?.rocks ?? "stone";
/** Every planet, moon and star with a name, in all systems. */
export const NAMED_BODIES = [
  ...SOLAR_SYSTEM.bodies,
  ...STAR_SYSTEMS.flatMap((system) => system.bodies),
];
/** Public service beacons. They have no walkable interior. */
export const SERVICE_DEPOTS: Readonly<Record<string, ServiceDepot>> = {
  [HOME_SYSTEM]: {
    id: "service:shared-berths",
    name: "Berth depot",
    x: 0,
    y: 0,
    radiusM: 150,
  },
  ...Object.fromEntries(STAR_SYSTEMS.map(({ id, depot }) => [id, depot])),
};
/** The depot of a system, at its gate as the gate stands in the world. */
export function depotOf(
  systemId: string,
  gateOf: (
    id: string,
  ) => { systemId: string; x: number; y: number } | null | undefined,
): ServiceDepot | undefined {
  const depot = SERVICE_DEPOTS[systemId],
    gate = depot?.gateId ? gateOf(depot.gateId) : undefined;
  return gate?.systemId === systemId
    ? { ...depot!, x: gate.x, y: gate.y }
    : depot;
}
