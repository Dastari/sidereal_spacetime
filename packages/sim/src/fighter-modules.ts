/**
 * The three parts of a snub fighter that its owner can exchange as a whole (#434): nose, wings and
 * drive. A swap goes through the ship builder like every other change. Guns and thrusters go along to
 * their place on the new wings; a new drive brings what it needs behind the seat.
 */
import type { ShapeTilePlacement } from "@sidereal/content/construction-grammar";
import {
  NOSE_X,
  SNUB_DRIVES,
  SNUB_FIGHTERS,
  SNUB_NOSES,
  SNUB_WINGS,
  snubDrive,
  snubWings,
} from "@sidereal/content/prefabs/snub-fighters";
import type {
  PrefabMount,
  PrefabMountTile,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

export interface FighterModules {
  nose: keyof typeof SNUB_NOSES;
  wings: keyof typeof SNUB_WINGS;
  drive: keyof typeof SNUB_DRIVES;
}
export type FighterSlot = keyof FighterModules;
export const FIGHTER_SLOTS: readonly FighterSlot[] = ["nose", "wings", "drive"];
export const FIGHTER_MODULES: {
  readonly [S in FighterSlot]: Readonly<Record<FighterModules[S], string>>;
} = {
  nose: { lance: "Long point", crown: "Round", hammer: "Blunt" },
  wings: { delta: "Straight", dart: "Bent back", kite: "Reaching forward" },
  drive: {
    twin: "Two short engines",
    ion: "Ion drive",
    odd: "Odd pair",
    choir: "Resonance drive",
  },
};
const SLOT_LABELS = { nose: "Nose", wings: "Wings", drive: "Drive" } as const;
export const fighterSlotLabel = (slot: FighterSlot) => SLOT_LABELS[slot];
export const fighterModuleLabel = (slot: FighterSlot, kind: string) =>
  (FIGHTER_MODULES[slot] as Readonly<Record<string, string>>)[kind];

const kindsOf = <S extends FighterSlot>(slot: S) =>
  Object.keys(FIGHTER_MODULES[slot]) as FighterModules[S][];
const tilesKey = (tiles: readonly ShapeTilePlacement[]) =>
  tiles
    .map((t) => `${t.shape}:${t.x}:${t.y}:${t.rot}:${!!t.reflected}`)
    .sort()
    .join();

type Doc = ShipPrefabDocumentV1;
const isHull = (v: Doc["volumes"][number]) => v.kind === "hull" && v.deck === 0;
const inNose = (t: ShapeTilePlacement) => t.x >= NOSE_X;
const noseTiles = (ship: Doc) =>
  ship.volumes.find(isHull)?.tiles.filter(inNose) ?? [];
const wingTiles = (ship: Doc, side: "p" | "s") =>
  ship.volumes.find((v) => v.id === `wing-${side}`)?.tiles ?? [];

/** What stands where a drive has its pieces: behind the tail, beside the seat's door and on the back. */
const ofDrive = (m: PrefabMount) => {
  const [x, y] = m.at,
    onKeel = y >= 0 && y <= 2;
  return (
    onKeel &&
    ((m.attach === "face" && m.normal === "aft" && x === 0) ||
      (m.attach === "interior" && x === 3 && y === 1) ||
      (m.attach === "top" && m.component.startsWith("solar-array.") && x === 3))
  );
};
const spotKey = (m: PrefabMount) =>
  `${m.component}@${m.attach}:${m.at.join()}:${m.attach === "top" ? "" : m.normal}`;
const driveOf = (kind: FighterModules["drive"]) => {
  const { engines, solar, spare } = snubDrive(kind);
  return [...engines, ...solar, spare];
};
const spots = (mounts: readonly PrefabMount[]) =>
  mounts.map(spotKey).sort().join();

/** Which of its modules a fighter has, or undefined for any other ship. One that somebody changed by
 * hand is left out. */
export function fighterModules(
  ship: ShipPrefabDocumentV1,
): Partial<FighterModules> | undefined {
  if (!SNUB_FIGHTERS.some(({ id }) => id === ship.id)) return undefined;
  const nose = tilesKey(noseTiles(ship)),
    port = tilesKey(wingTiles(ship, "p")),
    starboard = tilesKey(wingTiles(ship, "s")),
    drive = spots(ship.mounts.filter(ofDrive));
  return {
    nose: kindsOf("nose").find((k) => tilesKey(SNUB_NOSES[k]()) === nose),
    wings: kindsOf("wings").find((k) => {
      const tiles = snubWings(k);
      return (
        tilesKey(tiles.port) === port && tilesKey(tiles.starboard) === starboard
      );
    }),
    drive: kindsOf("drive").find((k) => spots(driveOf(k)) === drive),
  };
}

export interface FighterModule {
  slot: FighterSlot;
  to: string;
  /** New machines are called that, with their place behind it. */
  id: string;
}

/** The wings of an outside as others see it, by the name of the module. */
export function withWings(
  ship: ShipPrefabDocumentV1,
  to: FighterModules["wings"],
): ShipPrefabDocumentV1["volumes"] {
  const { port, starboard } = snubWings(to);
  return ship.volumes.map((v) =>
    v.id === "wing-p"
      ? { ...v, tiles: port }
      : v.id === "wing-s"
        ? { ...v, tiles: starboard }
        : v,
  );
}

/** The fighter with that module, or why it cannot have it. */
export function withFighterModule(
  ship: ShipPrefabDocumentV1,
  { slot, to, id }: FighterModule,
): ShipPrefabDocumentV1 | string {
  const now = fighterModules(ship);
  if (!now) return "Only a snub fighter has parts like that";
  if (!fighterModuleLabel(slot, to)) return "There is no such part";
  if (now[slot] === to) return "It has that already";
  if (slot === "nose") {
    if (!now.nose) return "Take the extra hull off the nose first";
    const tiles = SNUB_NOSES[to as FighterModules["nose"]]();
    return {
      ...ship,
      volumes: ship.volumes.map((v) =>
        isHull(v)
          ? { ...v, tiles: [...v.tiles.filter((t) => !inNose(t)), ...tiles] }
          : v,
      ),
    };
  }
  if (slot === "wings") {
    if (!now.wings) return "The wings of this ship cannot be exchanged";
    const from = SNUB_WINGS[now.wings],
      next = SNUB_WINGS[to as FighterModules["wings"]],
      onWing = new Set<string>(),
      stand = (t: PrefabMountTile): PrefabMountTile => {
        const [x, y] = t.at;
        if (x !== from.gun[0] || (y !== from.gun[1] && y !== 1 - from.gun[1]))
          return t;
        onWing.add(t.id);
        return {
          ...t,
          at: [next.gun[0], y === from.gun[1] ? next.gun[1] : 1 - next.gun[1]],
        };
      },
      mountTiles = (ship.mountTiles ?? []).map(stand),
      placeOf = new Map(mountTiles.map((t) => [t.id, t.at]));
    return {
      ...ship,
      volumes: withWings(ship, to as FighterModules["wings"]),
      ...(ship.mountTiles ? { mountTiles } : {}),
      mounts: ship.mounts.map((m) => {
        if (m.tile !== undefined && onWing.has(m.tile))
          return { ...m, at: [...placeOf.get(m.tile)!] };
        const [x, y] = m.at,
          onTip =
            m.attach === "face" &&
            x === from.tip &&
            ((m.normal === "port" && y === 4) ||
              (m.normal === "starboard" && y === -2));
        return onTip ? { ...m, at: [next.tip, y] } : m;
      }),
    };
  }
  const old = new Set(ship.mounts.filter(ofDrive)),
    wanted = driveOf(to as FighterModules["drive"]).map((m) => {
      const same = [...old].find((o) => spotKey(o) === spotKey(m));
      if (!same) return { ...m, id: `${id}-${m.id}` };
      old.delete(same);
      return undefined;
    });
  return {
    ...ship,
    mounts: [
      ...ship.mounts.filter((m) => !old.has(m)),
      ...wanted.filter((m) => m !== undefined),
    ],
  };
}

/** What has to be exchanged to make the one fighter into the other. */
export function fighterChanges(
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
): (FighterModule & { from?: string })[] {
  const was = fighterModules(before),
    is = fighterModules(after);
  if (!was || !is) return [];
  const known = new Set(before.mounts.map((m) => m.id));
  return FIGHTER_SLOTS.flatMap((slot) => {
    const to = is[slot];
    if (!to || to === was[slot]) return [];
    // New machines keep the names that they got in the design.
    const named =
      slot === "drive"
        ? driveOf(is.drive!).flatMap((m) => {
            const there = after.mounts.find(
              (x) => ofDrive(x) && spotKey(x) === spotKey(m),
            );
            return there &&
              !known.has(there.id) &&
              there.id.endsWith(`-${m.id}`)
              ? [there.id.slice(0, -m.id.length - 1)]
              : [];
          })[0]
        : undefined;
    return [
      { slot, to, id: named ?? slot, ...(was[slot] && { from: was[slot] }) },
    ];
  });
}

/** "Bent back wings". */
export const fighterModuleWords = ({ slot, to }: Omit<FighterModule, "id">) =>
  `${fighterSlotLabel(slot)}: ${fighterModuleLabel(slot, to)?.toLowerCase() ?? to}`;
