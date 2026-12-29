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

class MissingAssetError extends Error {
  constructor(
    readonly url: string,
    readonly kit: boolean,
    message: string,
  ) {
    super(message);
  }
}

const HEARTBEAT_MS = 1_000;
const pulseListeners = new Set<() => void>();
function notifyFetchProgress() {
  for (const fn of pulseListeners) fn();
}

async function readResponseBytes(
  res: Response,
  url: string,
  kit: boolean,
): Promise<ArrayBuffer> {
  notifyFetchProgress();
  if (!res.body) {
    try {
      const bytes = await res.arrayBuffer();
      notifyFetchProgress();
      return bytes;
    } catch (err) {
      throw new MissingAssetError(
        url,
        kit,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.byteLength) {
        chunks.push(value);
        total += value.byteLength;
        notifyFetchProgress();
      }
    }
  } catch (err) {
    throw new MissingAssetError(
      url,
      kit,
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    reader.releaseLock();
  }
  if (
    chunks.length === 1 &&
    chunks[0]!.byteOffset === 0 &&
    chunks[0]!.byteLength === chunks[0]!.buffer.byteLength
  ) {
    return chunks[0]!.buffer as ArrayBuffer;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

async function fetchBytes(url: string, kit = false): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new MissingAssetError(
      url,
      kit,
      err instanceof Error ? err.message : String(err),
    );
  }
  if (!res.ok) throw new MissingAssetError(url, kit, `${url}: ${res.status}`);
  return readResponseBytes(res, url, kit);
}

let kitPromise: Promise<StationKit> | undefined;
function getKit(): Promise<StationKit> {
  return (kitPromise ??= loadStationKit(
    STATION_KIT_URLS,
    (url) => fetchBytes(url, true),
    paintRow,
  ).catch((err) => {
    kitPromise = undefined;
    throw err;
  }));
}

const furnishKit = createStationKit([], stationFurnishRow);
const furnishAsked = new Map<string, Promise<void>>();
async function loadFurnish(urls: readonly string[]): Promise<void> {
  await Promise.all(
    urls.map((url) => {
      let job = furnishAsked.get(url);
      if (!job) {
        job = fetchBytes(url, false)
          .then((bytes) => {
            furnishKit.add(readStationKitFile(bytes));
          })
          .catch((error: unknown) => {
            console.warn("station furniture unavailable", error);
            furnishAsked.delete(url);
            throw error;
          });
        furnishAsked.set(url, job);
      }
      return job;
    }),
  );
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
  let lastPulse = performance.now();
  const pulse = () => {
    if (cancelled.has(id)) return;
    const now = performance.now();
    if (now - lastPulse >= HEARTBEAT_MS) {
      lastPulse = now;
      post({ kind: "progress", id });
    }
  };
  pulseListeners.add(pulse);
  try {
    const station = compileForWorkerCore(request);
    if (cancelled.has(id)) return;

    // Stage 1: send quick plan-derived far mesh immediately so arriving players see something at once.
    const quick = buildExteriorQuickFar(station);
    lastPulse = performance.now();
    post(
      { kind: "quickFar", id, data: quick },
      collectPackedTransfers([quick.quickFar]),
    );

    // Fetch only the exterior kit and the furnish GLB(s) actually referenced by outside scenery.
    // Fail fast on the first missing kit/furnish file so the loading gate never waits behind a known failure.
    const furnishUrls = outsideFurnishUrls(station.furnish?.outside);
    const [kit] = await Promise.all([
      getKit(),
      furnishUrls.length ? loadFurnish(furnishUrls) : Promise.resolve(),
    ]);
    if (cancelled.has(id)) return;
    pulse();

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
      onProgress: pulse,
      onNear(near) {
        if (cancelled.has(id)) return;
        lastPulse = performance.now();
        post(
          { kind: "near", id, data: near },
          collectPackedTransfers(
            near.meshes.map((m) => m.packed),
            [...near.shellCards, ...near.roofCards.map(([, c]) => c)],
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
    if (cancelled.has(id)) return;
    if (err instanceof MissingAssetError) {
      post({
        kind: "assetError",
        id,
        urls: [err.url],
        kit: err.kit,
        message: err.message,
      });
    } else {
      post({
        kind: "error",
        id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  } finally {
    pulseListeners.delete(pulse);
    inFlight.delete(id);
    cancelled.delete(id);
  }
};
