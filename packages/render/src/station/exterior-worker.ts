/**
 * Dedicated module worker for station exterior compilation, kit stamping,
 * vertex lighting, compact buffer packing, tilt sorting, far-view sampling,
 * and distant mesh joining. Keeps all heavy CPU work off the main thread.
 */
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { loadStationKit, type StationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import { STATION_FIXED_PAINT_ROW } from "../station-kit/paints";
import { stationKitLinks } from "../station-ways-kit";
import {
  createStationFurnishLoader,
  stationFurnishPiecesOf,
} from "../station-furnish/game-furnish";
import pieceFiles from "../station-furnish/piece-files.json";
import { createStationPieces, type StationPieceSet } from "./pieces";
import {
  buildExteriorPacked,
  buildExteriorQuickFar,
  collectPackedTransfers,
  compileForWorker,
  type ExteriorWorkerMessage,
  type ExteriorWorkerRequest,
} from "./exterior-build";

type WorkerInput =
  | { kind: "build"; request: ExteriorWorkerRequest }
  | { kind: "cancel"; id: number };

const paintRow = (paint: string) =>
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];

const FURNISH_FILE_OF = new Map<string, string>(
  Object.entries(pieceFiles).flatMap(([group, ids]) =>
    ids.map((id) => [id, `/assets/station/furnish-r008/${group}.glb`] as const),
  ),
);

let kitPromise: Promise<StationKit> | undefined;
function getKit(): Promise<StationKit> {
  return (kitPromise ??= loadStationKit(
    STATION_KIT_URLS,
    async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      return res.arrayBuffer();
    },
    paintRow,
  ).catch((err) => {
    kitPromise = undefined;
    throw err;
  }));
}

const furnishLoader = createStationFurnishLoader(async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.arrayBuffer();
});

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
    cancelled.add(data.id);
    return;
  }
  const { request } = data;
  const { id } = request;
  try {
    const station = compileForWorker(request);
    if (!station) {
      post({ kind: "error", id, message: "Station plan unavailable" });
      return;
    }
    if (cancelled.has(id)) {
      cancelled.delete(id);
      return;
    }

    // Stage 1: send quick plan-derived far mesh immediately so arriving players see something at once.
    const quick = buildExteriorQuickFar(station);
    post(
      { kind: "quickFar", id, data: quick },
      collectPackedTransfers([quick.quickFar]),
    );

    // Fetch only the exterior kit and the furnish GLB(s) actually referenced by outside scenery.
    const furnishUrls = outsideFurnishUrls(station.furnish?.outside);
    const [kit] = await Promise.all([
      getKit(),
      furnishUrls.length ? furnishLoader.load(furnishUrls) : Promise.resolve(),
    ]);
    if (cancelled.has(id)) {
      cancelled.delete(id);
      return;
    }

    const pieces: StationPieceSet = createStationPieces({
      ...stationKitPieces(kit, { hullLod: 1 }),
      link: stationKitLinks(kit),
      ...stationFurnishPiecesOf(furnishLoader.kit),
    });

    const { far } = buildExteriorPacked(station, pieces, {
      paintSets: request.paintSets,
      factionId: request.factionId,
      onNear(near) {
        if (cancelled.has(id)) return;
        post(
          { kind: "near", id, data: near },
          collectPackedTransfers(
            near.meshes.map((m) => m.packed),
            [...near.shellCards, ...near.roofCards.map(([, c]) => c)],
          ),
        );
      },
    });
    if (cancelled.has(id)) {
      cancelled.delete(id);
      return;
    }
    post(
      { kind: "far", id, data: far },
      collectPackedTransfers([far.far, far.joined]),
    );
  } catch (err) {
    cancelled.delete(id);
    post({
      kind: "error",
      id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
