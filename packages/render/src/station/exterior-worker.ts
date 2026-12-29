/**
 * Dedicated module worker for station exterior compilation, kit stamping,
 * vertex lighting, compact buffer packing, tilt sorting, far-view sampling,
 * and distant mesh joining. Keeps all heavy CPU work off the main thread
 * without bundling `@babylonjs/core` or station/catalog JSONs.
 */
import {
  createStationKit,
  loadStationKit,
  readStationKitFile,
  type StationKit,
} from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { STATION_FIXED_PAINT_ROW } from "../station-kit/paints";
import { stationFurnishRow } from "../station-furnish/paint-rows";
import pieceFiles from "../station-furnish/piece-files.json";
import { createStationPieces, type StationPieceSet } from "./pieces";
import {
  buildExteriorPackedCore,
  buildExteriorQuickFar,
  collectPackedTransfers,
  compileForWorkerCore,
  type ExteriorWorkerMessage,
  type ExteriorWorkerRequest,
} from "./exterior-build-core";

type WorkerInput =
  | { kind: "build"; request: ExteriorWorkerRequest }
  | { kind: "cancel"; id: number };

const STATION_KIT_URLS = [
  "structure",
  "ways",
  "docks",
  "hull",
  "facade",
  "roof",
  "services",
].map((group) => `/assets/station/kit-r001/${group}.glb`);

const paintRow = (paint: string) =>
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];

const FURNISH_FILE_OF = new Map<string, string>(
  Object.entries(pieceFiles).flatMap(([group, ids]) =>
    ids.map((id) => [id, `/assets/station/furnish-r008/${group}.glb`] as const),
  ),
);

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.arrayBuffer();
}

let kitPromise: Promise<StationKit> | undefined;
function getKit(): Promise<StationKit> {
  return (kitPromise ??= loadStationKit(
    STATION_KIT_URLS,
    fetchBytes,
    paintRow,
  ).catch((err) => {
    kitPromise = undefined;
    throw err;
  }));
}

const furnishKit = createStationKit([], stationFurnishRow);
const furnishAsked = new Map<string, Promise<boolean>>();
async function loadFurnish(urls: readonly string[]): Promise<string[]> {
  const missed: string[] = [];
  await Promise.all(
    urls.map(async (url) => {
      let job = furnishAsked.get(url);
      if (!job) {
        job = fetchBytes(url)
          .then((bytes) => {
            furnishKit.add(readStationKitFile(bytes));
            return true;
          })
          .catch((error: unknown) => {
            console.warn("station furniture unavailable", error);
            furnishAsked.delete(url);
            return false;
          });
        furnishAsked.set(url, job);
      }
      if (!(await job)) missed.push(url);
    }),
  );
  return missed;
}

const inFlight = new Set<number>();
const cancelled = new Set<number>();

function outsideFurnishUrls(
  outside: readonly (readonly [string, ...unknown[]])[] | undefined,
): string[] {
  if (!outside?.length) return [];
  const urls = new Set<string>();
  for (const row of outside) {
    const url = FURNISH_FILE_OF.get(row[0]);
    if (url) urls.add(url);
  }
  return [...urls];
}

function post(msg: ExteriorWorkerMessage, transfer: Transferable[] = []) {
  self.postMessage(msg, { transfer });
}

self.onmessage = async ({ data }: MessageEvent<WorkerInput>) => {
  if (data.kind === "cancel") {
    // Only record cancellation for an active job so late cancels never leak IDs.
    if (inFlight.has(data.id)) cancelled.add(data.id);
    return;
  }
  const { request } = data;
  const { id } = request;
  inFlight.add(id);
  try {
    const station = compileForWorkerCore(request);
    if (cancelled.has(id)) return;

    // Stage 1: send quick plan-derived far mesh immediately so arriving players see something at once.
    const quick = buildExteriorQuickFar(station);
    post(
      { kind: "quickFar", id, data: quick },
      collectPackedTransfers([quick.quickFar]),
    );

    // Fetch only the exterior kit and the furnish GLB(s) actually referenced by outside scenery.
    const furnishUrls = outsideFurnishUrls(station.furnish?.outside);
    const [kit, missingFurnish] = await Promise.all([
      getKit(),
      furnishUrls.length
        ? loadFurnish(furnishUrls)
        : Promise.resolve<string[]>([]),
    ]);
    if (cancelled.has(id)) return;

    const pieces: StationPieceSet = createStationPieces({
      ...stationKitPieces(kit, { hullLod: 1 }),
      scenery(sink, [piece, x, y, z, turnDeg, scale], far) {
        if (furnishKit.has(piece))
          furnishKit.stamp(sink, piece, x, y, z, (turnDeg * Math.PI) / 180, {
            lod: far ? 1 : 0,
            stretch: [scale, scale, scale],
          });
      },
    });

    const { far } = buildExteriorPackedCore(station, pieces, {
      paintSets: request.paintSets,
      factionId: request.factionId,
      roofFields: request.roofFields,
      roofBatteries: request.roofBatteries,
      roofItems: request.roofItems,
      onNear(near) {
        if (cancelled.has(id)) return;
        const payload = missingFurnish.length
          ? { ...near, missingFurnish }
          : near;
        post(
          { kind: "near", id, data: payload },
          collectPackedTransfers(
            payload.meshes.map((m) => m.packed),
            [...payload.shellCards, ...payload.roofCards.map(([, c]) => c)],
          ),
        );
      },
    });
    if (cancelled.has(id)) return;
    post(
      { kind: "far", id, data: far },
      collectPackedTransfers([far.far, far.joined]),
    );
  } catch (err) {
    post({
      kind: "error",
      id,
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    inFlight.delete(id);
    cancelled.delete(id);
  }
};
