/** The furniture as the game loads it: first the files that the rooms in view
 * need, the others after the first picture (#966). */
import { overheadRows } from "../gantry-rows";
import { lateFiles } from "../late-files";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  hostedStation,
  stationFixtureSize,
  type CompiledStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import { machineKitUrl } from "../machine-kit/pieces";
import type { StationSink } from "../station/geometry";
import {
  createStationPieces,
  type StationFixtureSpec,
  type StationPieceSet,
} from "../station/pieces";
import {
  createStationKit,
  readStationKitFile,
  type StationKit,
} from "../station-kit/kit-file";
import {
  STATION_MACHINES,
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishRow,
} from "./furnish";
import { stationWornPieces, WORN_GROUP } from "./worn";
import pieceFiles from "./piece-files.json";

/** Which file a piece is in. A test compares the list with the files. */
const FILE_OF: ReadonlyMap<string, string> = new Map([
  ...Object.entries(pieceFiles).flatMap(([group, ids]) =>
    ids.map((id) => [id, `/assets/station/furnish-r008/${group}.glb`] as const),
  ),
  // The same machines as on ships (#858).
  ...STATION_MACHINES.map((id) => [id, machineKitUrl(id)] as const),
]);
export const STATION_FURNISH_URLS: readonly string[] = [
  ...new Set(FILE_OF.values()),
];

/** What a fixture is made of, as the fixture itself says. */
function piecesOfFixture(spec: StationFixtureSpec): readonly string[] {
  const used: string[] = [],
    sink = { at: () => sink } as unknown as StationSink;
  stationFurnishFixtures({
    has: () => true,
    piece: () => undefined,
    ids: () => [],
    stamp: (_, id) => void used.push(id),
  })[spec.kind]?.(sink, spec);
  return used;
}
const needs = new WeakMap<CompiledStation, Map<string, readonly string[]>>();
/** The files with everything that stands in a room. */
export function stationFurnishFiles(
  station: CompiledStation,
  roomId: string,
): readonly string[] {
  let rooms = needs.get(station);
  if (!rooms) needs.set(station, (rooms = new Map()));
  let files = rooms.get(roomId);
  if (files) return files;
  const used = new Set(
    [
      ...(station.furnish?.rooms[roomId] ?? []),
      ...overheadRows(station.plan, roomId),
    ].map(([piece]) => piece),
  );
  for (const fixture of station.plan.fixtures) {
    if (fixture.room !== roomId) continue;
    const { id, kind, group, material } = fixture,
      size = stationFixtureSize(fixture) ?? [1, 1, 1];
    for (const piece of piecesOfFixture({ id, kind, size, group, material }))
      used.add(piece);
  }
  if (station.rooms.get(roomId)?.mood) used.add(pieceFiles[WORN_GROUP][0]!);
  files = [...new Set([...used].flatMap((piece) => FILE_OF.get(piece) ?? []))];
  rooms.set(roomId, files);
  return files;
}
const whole = new WeakMap<CompiledStation, readonly string[]>();
/** The files with everything that a station has in its rooms and round it: what can be seen of it from
 * space. Each station asks for its own only (#2435). */
export function stationFurnishFilesOf(
  station: CompiledStation,
): readonly string[] {
  let files = whole.get(station);
  if (!files) {
    const { furnish } = station,
      rooms = [...station.rooms.keys()];
    files = [
      ...new Set([
        ...rooms.flatMap((id) => stationFurnishFiles(station, id)),
        ...[
          ...(furnish?.outside ?? []).map(([piece]) => piece),
          // From afar the screens have their painted pictures.
          ...rooms.flatMap((id) =>
            (furnish?.rooms[id] ?? []).map(([piece]) => `picture.${piece}`),
          ),
        ].flatMap((piece) => FILE_OF.get(piece) ?? []),
      ]),
    ];
    whole.set(station, files);
  }
  return files;
}
/** The files for everything in view from a place, with the doors shut. */
export function stationFurnishFilesAt(
  ref: StationPlanRef,
  deck: number,
  at: StationPoint,
): readonly string[] {
  const station = hostedStation(ref);
  if (!station) return STATION_FURNISH_URLS;
  const rooms = visibleStationRooms(station, deck, ...at, new Set());
  return [
    ...new Set([...rooms].flatMap((id) => stationFurnishFiles(station, id))),
  ];
}

/** One kit that grows with every file. */
export function createStationFurnishLoader(
  read: (url: string) => Promise<ArrayBuffer>,
  /** Called when a file did not come. */
  missed: (url: string) => void = () => {},
) {
  const kit = createStationKit([], stationFurnishRow),
    asked = new Map<string, Promise<void>>(),
    /** Those that came in, and those that could not be had. */
    over = new Set<string>();
  const load = (url: string) => {
    let file = asked.get(url);
    if (!file) {
      file = read(url)
        .then((bytes) => kit.add(readStationKitFile(bytes)))
        .catch((error: unknown) => {
          // What is in it stays away; the next station asks again.
          console.warn("station furniture unavailable", error);
          asked.delete(url);
          missed(url);
        })
        .finally(() => over.add(url));
      asked.set(url, file);
    }
    return file;
  };
  return {
    kit: kit as StationKit,
    load: (urls: readonly string[]) => Promise.all(urls.map(load)),
    has: (url: string) => asked.has(url),
    failed: (url: string) => over.has(url) && !asked.has(url),
    /** Asks for files that nobody has asked for. True when no more will come. */
    ready(urls: readonly string[]) {
      const missing = urls.filter((url) => !over.has(url));
      missing.forEach(load);
      return !missing.length;
    },
  };
}
const late = new Set<() => void>();
/** Furniture that came too late for the rooms it belongs to is here now. */
export function onLateFurniture(redraw: () => void) {
  late.add(redraw);
  return () => void late.delete(redraw);
}
const missing = new Set<string>();
const furnitureCame = () => {
  const urls = [...missing];
  missing.clear();
  void loader.load(urls).then(() => {
    if (urls.some(loader.has)) late.forEach((redraw) => redraw());
  });
};
const loader = createStationFurnishLoader(
  async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.arrayBuffer();
  },
  (url) => {
    missing.add(url);
    lateFiles.ask(url, furnitureCame);
  },
);

/** Optional plant kits use the same late-file recovery as ordinary furniture. */
export const stationPlantAssets = { kit: loader.kit, ready: loader.ready };

/** Furniture is left out, and a fixture plain, when its file could not be had. */
export function stationFurnishPiecesOf(
  kit: StationKit,
): Pick<StationPieceSet, "dress" | "fixture" | "worn" | "scenery"> {
  const plain = createStationPieces();
  return {
    dress: stationFurnishDress(kit, { pages: true }),
    worn: stationWornPieces(kit),
    scenery(sink, [piece, x, y, z, turnDeg, scale], far) {
      if (kit.has(piece))
        kit.stamp(sink, piece, x, y, z, (turnDeg * Math.PI) / 180, {
          lod: far ? 1 : 0,
          stretch: [scale, scale, scale],
        });
    },
    fixture: Object.fromEntries(
      Object.entries(stationFurnishFixtures(kit)).map(([kind, draw]) => [
        kind,
        (sink, spec) =>
          (piecesOfFixture(spec).every(kit.has)
            ? draw
            : (plain.fixture[kind] ?? plain.box))(sink, spec),
      ]),
    ),
  };
}
const pieces = stationFurnishPiecesOf(loader.kit);
/** For the inside of a station. A room can be drawn once `ready` says so. */
export const stationFurnishByRoom = {
  pieces,
  ready: (station: CompiledStation, roomId: string) =>
    loader.ready(stationFurnishFiles(station, roomId)),
};
/** For the outside of stations. One can be drawn once `ready` says so. */
export const stationFurnishOutside = {
  pieces,
  /** A known miss can precede the last outstanding download. */
  failed: (station: CompiledStation) =>
    stationFurnishFilesOf(station).some(loader.failed),
  ready: (station: CompiledStation) =>
    loader.ready(stationFurnishFilesOf(station)),
};
/** Everything, for a view that shows any room. */
export async function stationFurnishPieces(): Promise<
  Partial<StationPieceSet>
> {
  await loader.load(STATION_FURNISH_URLS);
  return pieces;
}
/** Asks for every file that is still missing: 3.6 MB for all of them together (2026-12-28). */
export const stationFurnishAhead = () =>
  void loader.ready(STATION_FURNISH_URLS);
/** Asks for only the furniture files visible from a station spot. */
export const stationFurnishAheadAt = (
  ref: StationPlanRef,
  deck: number,
  at: StationPoint,
) => void loader.ready(stationFurnishFilesAt(ref, deck, at));
export async function stationFurnishKit() {
  await loader.load(STATION_FURNISH_URLS);
  return loader.kit;
}
/** One piece; undefined when its file cannot be had. */
export async function stationFurnishPiece(id: string) {
  const file = FILE_OF.get(id);
  if (file) await loader.load([file]);
  return loader.kit.piece(id);
}
