import { assetSha256, verifyImmutableAssetSha256 } from "../asset-digest";
import cabin from "./cabin-kit.json";
import pins from "./orbital-kit.json";
import { technologyPieces } from "@sidereal/content/technology-art";
import { isJumpPart } from "@sidereal/content/jump-parts";
import { hasShipHead } from "@sidereal/content/ship-cameras";
import { plainPartId } from "@sidereal/content/technology";
import type { AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import type { LocalTemplate } from "./ship-view";
import type { DressedShip } from "@sidereal/sim/ship-dresser";

// Shared by the systems editor and moving door frames. Animation joint
// suffixes do not change the paint slot of a surface.
export function fleetMaterialChannel(name?: string) {
  const channel = name?.split(/[@~.]/)[0];
  if (channel && /^(core|ion|scr_blue|emit_c|emit_g|trace)$/.test(channel))
    return "emit_a";
  if (channel && /^(alarm|emit_w)$/.test(channel)) return "emit_b";
  if (channel === "rotor" || channel === "plate") return "metal";
  if (channel?.startsWith("gun_"))
    return channel === "gun_plate" ? "primary" : "accent";
  if (channel?.startsWith("cab_")) {
    const slot = channel.split("_")[1];
    return slot === "dark" ? "trim" : slot;
  }
  if (channel && /^(orange|hazard|yellow|blue|fabric_blue)$/.test(channel))
    return "accent";
  return channel;
}

// Visual revision only. Never rewrite a signed prefab, a mount ID or a gameplay definition.
export const fleetPieces = [...pins.pieces, ...technologyPieces];
const models = new Map(
  fleetPieces.flatMap((p) => {
    const match = /^(?:drive|module)\.(.+)$/.exec(p.id);
    const key = match?.[1] ?? (p.id.startsWith("reactor.") ? p.id : undefined);
    return key ? [[key, p] as const] : [];
  }),
);
/** A better technology shows its own model, or that of the plain part until it has one. */
export const fleetModel = (definitionId: string) =>
  models.get(definitionId) ?? models.get(plainPartId(definitionId));
/** Plain bytes: the server's own compression packs them far better than a gzip file inside. */
export const fleetUrl = (sha256: string) =>
  `/assets/ship-components/fleet/plain/${sha256}.bin`;
// Only immutable, verified bytes are shared. Failed requests are evicted for the next load.
const cache = new Map<string, Promise<Uint8Array>>();
export function fleetBytes(sha256: string, size: number) {
  let pending = cache.get(sha256);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(fleetUrl(sha256));
      if (!response.ok) throw Error("Fleet model unavailable: " + sha256);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (
        bytes.byteLength !== size ||
        !(await verifyImmutableAssetSha256(bytes, sha256)).ok
      )
        throw Error("Fleet model digest mismatch: " + sha256);
      return bytes;
    })().catch((error) => {
      cache.delete(sha256);
      throw error;
    });
    cache.set(sha256, pending);
  }
  return pending;
}

const drawnSurface = () =>
  new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(
        new URL("./machine-surface-worker.ts", import.meta.url),
        { type: "module" },
      ),
      failed = () => reject(Error("Machine surface not drawn"));
    worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = worker.onmessageerror = () => {
      worker.terminate();
      failed();
    };
  }).then(async (bytes) => {
    if ((await assetSha256(bytes)) !== pins.surfaceSha256)
      throw Error("Machine surface drawn differently");
    return bytes;
  });
let surface: Promise<Uint8Array> | undefined;
/** Three grain pictures that every machine shares. The game draws them itself, 1 MB
 * less to load; the file only comes when the drawing fails or is not the same to the byte. */
export function fleetSurface() {
  return (surface ??= drawnSurface()
    .catch(() => fleetBytes(pins.surfaceSha256, 512 * 512 * 12))
    .catch((error) => {
      surface = undefined;
      throw error;
    }));
}

export const fleetRoof = new Map(
  pins.pieces
    .filter((p) => p.id.startsWith("dorsal.") && p.id !== "dorsal.sump")
    .map((p) => [p.id, p]),
);

export async function fleetComponents(
  dressed: Pick<DressedShip, "components" | "objects">,
  exteriorOnly = false,
  canopy = false,
  portals: ReadonlySet<string> = new Set(),
  roof?: ReadonlySet<string>,
): Promise<Pick<LocalTemplate, "pieces" | "maps"> | undefined> {
  const wanted = new Set<(typeof fleetPieces)[number]>();
  for (const { component, placement } of dressed.components) {
    if (
      placement.mount.attach === "edge" ||
      (exteriorOnly && placement.mount.attach === "interior") ||
      // `../jump-drive` draws them.
      isJumpPart(component) ||
      // And `../ship-lamps` these.
      hasShipHead(component)
    )
      continue;
    const model = fleetModel(component);
    if (model) wanted.add(model);
  }
  if (
    !exteriorOnly &&
    dressed.objects.some((o) => o.designId === "shipyard.equipment.reactor")
  )
    wanted.add(models.get("reactor.lg")!);
  const glazing = canopy
    ? pins.pieces.filter(
        (p) =>
          p.id.startsWith("bow.") &&
          (!exteriorOnly ||
            ["bow.glass", "bow.joint", "bow.armor"].includes(p.id)),
      )
    : [];
  const frames = exteriorOnly
    ? []
    : pins.pieces.filter((p) => portals.has(p.id));
  const panels = roof
    ? [...fleetRoof.values()].filter((p) => roof.has(p.id))
    : [];
  if (!wanted.size && !glazing.length && !frames.length && !panels.length)
    return;
  const [maps, entries] = await Promise.all([
    fleetSurface(),
    Promise.all(
      [...wanted, ...glazing, ...frames, ...panels].map(async (pin) => {
        return [
          pin.id,
          { ...pin, bytes: await fleetBytes(pin.sha256, pin.bytes) },
        ] as const;
      }),
    ),
  ]);
  return { maps, pieces: new Map(entries) };
}

// Only fixtures with identical source frames and a matching Orbital export can
// replace an installed prop. Unrelated room furniture keeps its authored art.
const fixtures = new Map(
  [
    ...pins.pieces.filter((p) => p.id.startsWith("prop.props_")),
    // Ship furniture has only this model.
    ...cabin.pieces,
  ].map((p) => [p.id, p]),
);
export const fixtureModel = (piece?: string | null) =>
  fixtures.get(piece ?? "");
/** A piece of the ship furniture, whatever its name says. */
const cabinIds = new Set(cabin.pieces.map((p) => p.id));
export const isCabinPiece = (id: string) => cabinIds.has(id);
/** Where ship furniture has its models; the older props have a study manifest for that. */
export const cabinProps = (): AuthoredStudyPiece[] =>
  cabin.pieces.map((p) => ({
    id: p.id,
    file: p.id + ".glb",
    frame: "piece-local",
    boundsMin: p.boundsMin as [number, number, number],
    boundsMax: p.boundsMax as [number, number, number],
    triangles: p.triangles,
    sha256: p.sha256,
    materials: [],
  }));
export async function fleetFixtures(
  rows: readonly { piece: string }[],
): Promise<LocalTemplate["pieces"]> {
  const unique = new Set(rows.map((r) => r.piece));
  const entries = await Promise.all(
    [...unique].flatMap((id) => {
      const pin = fixtures.get(id);
      return pin
        ? [
            fleetBytes(pin.sha256, pin.bytes).then(
              (bytes) => [id, { ...pin, bytes }] as const,
            ),
          ]
        : [];
    }),
  );
  return new Map(entries);
}
