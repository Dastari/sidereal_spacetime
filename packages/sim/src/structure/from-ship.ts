/** The plain input of the structure rules, made from a ship document. */
import {
  canopySegments,
  deriveInterior,
  whileUnchanged,
  logicWallPlacement,
  placeMount,
  prefabCargoGrids,
  placeMountTile,
  prefabOrigin,
  roomFinish,
  volumeGeometry,
  prefabPilotChair,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  COCKPIT_STYLES,
  type CockpitStyle,
} from "@sidereal/content/ship-prefab";
import { singleLeaves } from "@sidereal/content/door-leaves";
import { CONSTRUCTION_GRAMMAR } from "@sidereal/content/construction-grammar";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIP_SLOGANS, SHIP_THEMES } from "@sidereal/content/ship-themes";
import { SHIP_STRUTS } from "@sidereal/content/ship-landing";
import { shownMarkings } from "@sidereal/content/display-names";
import { TEXELS, type Pt2 } from "./layers";
import { blunt } from "./outline";
import { withCockpit } from "./cockpit";
import type { StructureInput, StructureMount } from "./build";
import type { StructureStairs, StructureStrut } from "./landing";
import { LOGIC_PANEL_HEIGHT_M } from "../ship-logic-model";
import { fireHolders } from "../fire-holders";
import { balanced, standsHere, strutPlaces } from "./landing-places";
import { frameOf } from "./pen";

const WORKS = new Set([
  "engineering",
  "workshop",
  "cargo",
  "hangar",
  "utility",
]);
const FLOOR = 3;

/** Floor tiles on the 1 m grid. The authored Wayfarer stands half a tile beside it:
 * its tiles come from its rooms. */
function tilesOf(
  floors: readonly { cell: readonly number[]; room: string }[],
  rooms: StructureInput["rooms"],
): StructureInput["floors"] {
  if (floors.every(({ cell }) => cell.every(Number.isInteger)))
    return floors.map(({ cell, room }) => ({
      cell: [cell[0]!, cell[1]!],
      room,
    }));
  return rooms.flatMap(({ id, rect: [x0, y0, x1, y1] }) =>
    Array.from({ length: (x1 - x0) * (y1 - y0) }, (_, i) => ({
      cell: [x0 + (i % (x1 - x0)), y0 + Math.floor(i / (x1 - x0))] as [
        number,
        number,
      ],
      room: id,
    })),
  );
}

/** The hull of every ship hangs this far under its deck, texels (owner, 2026-12-24). */
export const HULL_DEPTH = 22;
/** A hull of three or four metres would be higher than wide with that. */
const SMALL_BEAM = 4,
  SMALL_DEPTH = 13;
/** Ships whose cockpit is settled. */
const COCKPITS: Record<string, StructureInput["cockpit"]> = {
  "fed.m.wayfarer-plan": "canopy",
  "fed.s.wren": "canopy",
  "fed.s.wren-plan": "canopy",
  "fed.s.shuttle-plan": "canopy",
  "fed.m.heron-plan": "canopy",
  "fed.l.albatross-plan": "canopy",
  "rj.s.jackal-plan": "canopy",
  "rj.m.marauder-plan": "canopy",
  "rj.l.maw-plan": "canopy",
  "au.s.lumen": "upright",
  "au.s.lumen-plan": "upright",
  "au.m.crescent-plan": "upright",
  "au.l.cathedral-plan": "upright",
  "fed.s.petrel-plan": "dome",
  "fed.m.crest-plan": "canopy",
  "fed.l.kestrel-plan": "canopy",
  "fed.l.bastion-plan": "strip",
  "ind.m.mule-plan": "canopy",
  "cry.m.shard-plan": "canopy",
  "cw.s.patrol-plan": "canopy",
  "cw.m.cutter-plan": "strip",
  "au.s.shuttle-plan": "upright",
  "rj.s.shuttle-plan": "canopy",
  "cw.s.shuttle-plan": "canopy",
  "ind.s.shuttle-plan": "canopy",
  "cry.s.shuttle-plan": "canopy",
  "fed.xs.fighter-plan": "hood",
  "rj.xs.fighter-plan": "hood",
  "au.xs.fighter-plan": "hood",
  "cw.xs.fighter-plan": "hood",
  "ind.xs.fighter-plan": "hood",
  "cry.xs.fighter-plan": "hood",
};
/** What stands at the front of a fighter, from its plan. */
function tubOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): StructureInput["tub"] {
  const chair = prefabPilotChair(doc, catalog),
    helm = doc.mounts.find(({ id }) => id === chair?.helm);
  if (!chair || !helm) return undefined;
  const middle = ({ at }: { at: readonly number[] }): Pt2 => [
      at[0]! + 0.5,
      at[1]! + 0.5,
    ],
    machine = doc.mounts.find(
      ({ attach, at, id }) =>
        attach === "interior" && id !== helm.id && at[0] === helm.at[0],
    );
  return {
    seat: chair.at,
    desk: middle(helm),
    ...(machine && { machine: middle(machine) }),
  };
}
/** The cockpit of its design, without what the owner chose. */
export const plannedCockpit = (id: string) => COCKPITS[id];
/** Its cockpit is a hood that opens. */
export const hasHood = ({ id }: Pick<ShipPrefabDocumentV1, "id">) =>
  COCKPITS[id] === "hood";
/** A ship keeps its hood, and one without a settled cockpit has none to exchange. */
const cockpitOf = ({
  id,
  cockpit,
}: Pick<ShipPrefabDocumentV1, "id" | "cockpit">) =>
  COCKPITS[id] && COCKPITS[id] !== "hood" && cockpit ? cockpit : COCKPITS[id];
/** The cockpits that designs of one size wear (owner decision of 2026-12-24, sheets 53a to 53c). */
const SIZE_COCKPITS = new Map<string, ReadonlySet<string>>();
function cockpitsOfSize(size: ShipPrefabDocumentV1["sizeClass"]) {
  let kinds = SIZE_COCKPITS.get(size);
  if (!kinds) {
    // Nobody has drawn a larger one yet than for L.
    const as = size === "XL" ? "L" : size;
    kinds = new Set(
      Object.entries(COCKPITS).flatMap(([id, kind]) =>
        kind && prefabById(id)?.sizeClass === as ? [kind] : [],
      ),
    );
    SIZE_COCKPITS.set(size, kinds);
  }
  return kinds;
}
/** The cockpits a ship can have: those for its size whose glass fits its bow. */
export function cockpitChoices(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): CockpitStyle[] {
  if (!COCKPITS[doc.id] || hasHood(doc)) return [];
  const input = structureOfShip(doc, catalog),
    kinds = cockpitsOfSize(doc.sizeClass);
  return COCKPIT_STYLES.filter((cockpit) => {
    if (!kinds.has(cockpit)) return false;
    const plain = { ...input, cockpit };
    return withCockpit(plain) !== plain;
  });
}
export interface HullButton {
  /** The middle of its plate over the deck, m. */
  height: number;
  /** How far the wall behind it stands out of the hull line, m. */
  out: number;
  /** Pipes and edges lie behind it: so far it is back to the wall, m. */
  gap?: number;
}
/** The button beside the hatch where no plates stand before the wall. On a tub it sits on the rail
 * under the sill, or it would hang in the air while the hood is open. */
export const plainHullButton = (
  doc: Pick<ShipPrefabDocumentV1, "id">,
): HullButton =>
  hasHood(doc)
    ? { height: 0.68, out: 0.12 }
    : { height: LOGIC_PANEL_HEIGHT_M, out: 0 };
const HOLLOWS: Partial<
  Record<ShipPrefabDocumentV1["theme"], StructureInput["works"]>
> = {
  riftjack: "rough",
  aurelian: "clean",
  crystalline: "clean",
  industrial: "heavy",
};
/** The engine pod whose edge this is. */
function podUnder(
  geoms: readonly ReturnType<typeof volumeGeometry>[],
  main: string,
  [x, y]: Pt2,
) {
  const pod = geoms.find(
    ({ volume, outline }) =>
      volume.id !== main &&
      outline?.outer.some((a, i, all) => {
        const b = all[(i + 1) % all.length]!;
        return (
          Math.abs(
            Math.hypot(x - a[0], y - a[1]) +
              Math.hypot(x - b[0], y - b[1]) -
              Math.hypot(b[0] - a[0], b[1] - a[1]),
          ) < 1e-3
        );
      }),
  );
  return pod && { pod: pod.z[0] };
}
/** The struts of its plan. When an owner has changed the hull so that one of them would stand
 * under its middle, in the air or in a doorway, or it would tip over, it gets places for the shape it has now. */
function strutsOf(
  input: StructureInput,
  geoms: readonly ReturnType<typeof volumeGeometry>[],
  main: string,
): StructureStrut[] {
  const planned = SHIP_STRUTS[input.id]!;
  return (
    planned.every((place) => standsHere(input, place)) &&
    balanced(input, planned)
      ? planned
      : strutPlaces(input)
  ).map(([size, x, y, turn], i) => ({
    id: String(i),
    size,
    frame: { x, y, turn: (turn * Math.PI) / 180 },
    ...podUnder(geoms, main, [x, y]),
  }));
}
/** Goods go over a loader: only a hatch for people has stairs. */
const PEOPLE_DOOR = 2,
  GOODS = /cargo|stores|ore|freight|hold/;
function stairsOfDoors(
  outline: readonly Pt2[],
  mounts: readonly StructureMount[],
  steep: boolean,
): StructureStairs[] {
  return mounts.flatMap(({ id, door, at, cells }) => {
    if (!door || cells[0] > PEOPLE_DOOR || GOODS.test(id)) return [];
    for (const [i, a] of outline.entries()) {
      const b = outline[(i + 1) % outline.length]!,
        l = Math.hypot(b[0] - a[0], b[1] - a[1]),
        past =
          Math.hypot(at[0] - a[0], at[1] - a[1]) +
          Math.hypot(at[0] - b[0], at[1] - b[1]);
      if (past - l < 1e-6)
        return [
          { door: id, steep, frame: { ...frameOf(a, b), x: at[0], y: at[1] } },
        ];
    }
    return [];
  });
}
/** `cut`: the height the walls are cut at while walking, texels; without it
 * the ship is seen from outside, with its roof. */
export function structureOfShip(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  deck = 0,
  cut?: number,
): StructureInput {
  // Button placement, mounts and doors ask for the same deck. Share the
  // geometry only for this synchronous read, so later edits still take effect.
  return whileUnchanged(doc, () => buildShipInput(doc, catalog, deck, cut));
}

function buildShipInput(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  deck: number,
  cut?: number,
): StructureInput {
  // An edit can move a part to the end of the list, and small steps hang on its place.
  const plan = prefabById(doc.id)?.volumes.map(({ id }) => id) ?? [],
    place = ({ id }: { id: string }) =>
      plan.includes(id) ? plan.indexOf(id) : plan.length,
    geoms = [...doc.volumes]
      .sort((a, b) => place(a) - place(b))
      .map(volumeGeometry),
    [ox, oy] = prefabOrigin(doc),
    interior = deriveInterior(doc, deck, catalog),
    isCell = (id: string) =>
      interior.sockets.some(
        ({ room, designId }) => room === id && designId === "cabin.cell.bed",
      ),
    rooms = doc.rooms
      .filter((r) => r.deck === deck)
      .map((room) => {
        const { id, type, rect } = room,
          { use = type, ...finish } = roomFinish(room);
        return {
          id,
          // Whoever is locked in finds no rifles on the wall.
          use: use === "armory" && isCell(id) ? "cell" : use,
          finish,
          works: WORKS.has(type),
          rect: [...rect] as [number, number, number, number],
        };
      }),
    roomAt = (x: number, y: number) =>
      rooms.find(({ rect: [a, b, c, d] }) => x > a && x < c && y > b && y < d)
        ?.id ?? null,
    sides = (a: Pt2, b: Pt2): [string | null, string | null] => {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]),
        [nx, ny] = [(-(b[1] - a[1]) / l) * 0.3, ((b[0] - a[0]) / l) * 0.3];
      return [roomAt(mx + nx, my + ny), roomAt(mx - nx, my - ny)];
    },
    mounts: StructureMount[] = [],
    stands: [number, number, number, number][] = [];
  for (const mount of doc.mounts) {
    const spec = catalog.get(mount.component);
    if (mount.attach === "interior")
      stands.push([...placeMount(mount, spec, geoms, doc).rect]);
    if (mount.attach === "face") {
      const { z } = placeMount(mount, spec, geoms, doc);
      mounts.push({
        id: mount.id,
        on: "side",
        at: [...mount.at],
        cells: [spec?.cells[0] ?? 1, 1],
        z: [Math.floor(z[0]), Math.ceil(z[1])],
        ...(spec?.attach.includes("rear") && spec.thrustN && { engine: true }),
      });
    } else if (mount.attach === "top" && !mount.tile) {
      const [x0, y0, x1, y1] = placeMount(mount, spec, geoms, doc).rect;
      mounts.push({
        id: mount.id,
        on: "roof",
        at: [x0, y0],
        cells: [x1 - x0, y1 - y0],
      });
    }
  }
  for (const tile of doc.mountTiles ?? []) {
    const [x0, y0, x1, y1] = placeMountTile(tile, geoms).rect;
    mounts.push({
      id: tile.id,
      on: "roof",
      at: [x0, y0],
      cells: [x1 - x0, y1 - y0],
    });
  }
  // A window in the roof keeps its place free, with a frame, like a mount.
  for (const { id, at, size } of doc.skylights)
    mounts.push({
      ...{ id, on: "roof", glazed: true },
      ...{ at: [...at], cells: [...size] },
    });
  for (const { id, a, b, exterior } of interior.doors)
    if (exterior)
      mounts.push({
        id,
        on: "side",
        at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        cells: [Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])), 1],
        door: true,
      });
  const main = interior.volume,
    ys = geoms
      .find(({ volume }) => volume.id === main)!
      .outline!.outer.map((p) => p[1]),
    // Keep the base prefab's main-hull box and outline ONLY when a player edited the hull tiles,
    // so unmodified prefabs stay bit-identical while edited ships keep existing roof plates,
    // red accent panels, sunk deck, and ship name boards untouched.
    baseRef = (() => {
      const base = prefabById(doc.id);
      if (!base) return undefined;
      const baseVol =
        base.volumes.find((v) => v.id === main && v.deck === deck) ??
        base.volumes.find((v) => v.kind === "hull" && v.deck === deck);
      const curVol =
        doc.volumes.find((v) => v.id === main && v.deck === deck) ??
        doc.volumes.find((v) => v.kind === "hull" && v.deck === deck);
      if (!baseVol || !curVol) return undefined;
      const baseGeom = volumeGeometry(baseVol);
      const curGeom = volumeGeometry(curVol);
      if (!baseGeom.outline || !curGeom.outline) return undefined;
      const baseLoop = blunt(baseGeom.outline.outer).map(([x, y]): Pt2 => [
        x,
        y,
      ]);
      const curLoop = blunt(curGeom.outline.outer).map(([x, y]): Pt2 => [x, y]);
      const sameOutline =
        baseLoop.length === curLoop.length &&
        baseLoop.every(
          (p, i) =>
            Math.abs(p[0] - curLoop[i]![0]) < 1e-6 &&
            Math.abs(p[1] - curLoop[i]![1]) < 1e-6,
        );
      if (sameOutline) return undefined;
      const bxs = baseLoop.map((p) => p[0]);
      const bys = baseLoop.map((p) => p[1]);
      return {
        box: [
          Math.round(Math.min(...bxs)),
          Math.round(Math.min(...bys)),
          Math.round(Math.max(...bxs)),
          Math.round(Math.max(...bys)),
        ] as [number, number, number, number],
        outline: baseLoop,
      };
    })(),
    small =
      (baseRef
        ? baseRef.box[3] - baseRef.box[1]
        : Math.max(...ys) - Math.min(...ys)) <= SMALL_BEAM,
    // The boards are made for the name that players read, not for the one in the plan.
    letters = shownMarkings(doc).name.length,
    // A wall or door of the authored Wayfarer can stand outside of every room.
    inside = ({ rooms }: { rooms: [string | null, string | null] }) =>
      rooms.some((room) => room !== null);
  const input: StructureInput = {
    id: doc.id,
    deck,
    front: true,
    ...(doc.rooms.some((r) => r.tallHold && r.deck === deck) && {
      tallHold: true,
    }),
    belly: small ? SMALL_DEPTH : HULL_DEPTH,
    ...(small && { small }),
    ...(baseRef && { baseBox: baseRef.box, baseOutline: baseRef.outline }),
    ...(SHIP_STRUTS[doc.id] && {
      stairs: stairsOfDoors(
        geoms
          .find(({ volume }) => volume.id === main)!
          .outline!.outer.map(([x, y]): Pt2 => [x, y]),
        mounts,
        small,
      ),
    }),
    ...(letters && { name: letters }),
    ...(cockpitOf(doc) && { cockpit: cockpitOf(doc) }),
    ...(hasHood(doc) && { tub: tubOf(doc, catalog) }),
    ...(doc.role === "Gun platform" && { fort: true }),
    ...(doc.station && { station: true }),
    ...(doc.theme === "aurelian" && { crystals: true }),
    ...(doc.theme === "riftjack" && { patched: true }),
    ...(SHIP_SLOGANS[doc.theme] && { words: true }),
    ...(HOLLOWS[doc.theme] && { works: HOLLOWS[doc.theme] }),
    floor: FLOOR,
    wall: cut ?? CONSTRUCTION_GRAMMAR.deck.wallTopTexels,
    ...(cut !== undefined && { cut }),
    ...(SHIP_THEMES[doc.theme].pattern && {
      checks: Math.round(SHIP_THEMES[doc.theme].pattern!.cell.station * TEXELS),
    }),
    volumes: geoms.flatMap(({ volume, outline, z }) => {
      if (volume.deck !== deck || !outline) return [];
      const loop = blunt(outline.outer),
        glass =
          volume.id === main
            ? canopySegments(doc, outline.outer, deck).map(
                ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const,
              )
            : [];
      return [
        {
          id: volume.id,
          outline: loop.map(([x, y]): Pt2 => [x, y]),
          z: [z[0], z[1]] as [number, number],
          rooms: volume.id === main,
          glass: loop.flatMap((a, i) => {
            const b = loop[(i + 1) % loop.length]!,
              l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            return glass.some(
              ([x, y]) =>
                Math.abs(
                  Math.hypot(x - a[0], y - a[1]) +
                    Math.hypot(x - b[0], y - b[1]) -
                    l,
                ) < 1e-6,
            )
              ? [i]
              : [];
          }),
        },
      ];
    }),
    rooms,
    floors: tilesOf(interior.floors, rooms),
    edges: interior.partitions
      .map(({ a, b, type }) => ({
        a: [a[0], a[1]] as Pt2,
        b: [b[0], b[1]] as Pt2,
        kind: type === "wall.full" ? ("full" as const) : ("glazed" as const),
        rooms: sides(a, b),
      }))
      .filter(inside),
    doors: interior.doors
      .map(({ id, a, b, type }) => {
        const slide = singleLeaves(interior).get(id);
        return {
          id,
          a: [a[0], a[1]] as Pt2,
          b: [b[0], b[1]] as Pt2,
          rooms: sides(a, b),
          ...(slide !== undefined && {
            slide,
            ...(type === "door.airlock" && { seals: "air" as const }),
            ...(type === "door.blast" && { seals: "blast" as const }),
          }),
        };
      })
      .filter(inside),
    mounts,
    buttons: [
      ...(doc.logic?.devices ?? []).flatMap((device) => {
        if (device.kind !== "button") return [];
        const place = logicWallPlacement(doc, device, catalog);
        return "error" in place || place.side !== "interior" || !place.room
          ? []
          : [
              {
                room: place.room,
                at: [place.surface[0], place.surface[1]] as Pt2,
              },
            ];
      }),
      ...(deck
        ? []
        : fireHolders(
            doc,
            catalog,
            // A guest still learns the rooms: what hangs in one must not change with the next.
            doc.rooms.some(({ id }) => id.startsWith("unseen-")),
          )
      ).map(({ room, centreM: [x, ahead] }) => ({
        room,
        at: [ahead + ox, oy - x] as Pt2,
        half: 0.3,
      })),
    ],
    grids: prefabCargoGrids(doc, deck).map(({ rect }) => [...rect]),
    stands: [
      ...stands,
      ...interior.sockets.map(
        ({ at: [x, y], size: [w, d] }): [number, number, number, number] => [
          x,
          y,
          x + w,
          y + d,
        ],
      ),
    ],
  };
  return SHIP_STRUTS[doc.id]
    ? { ...input, struts: strutsOf(input, geoms, main ?? "") }
    : input;
}
