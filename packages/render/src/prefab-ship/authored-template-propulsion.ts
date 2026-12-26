import {
  composedShipComponentCatalog,
  catalogBaseRevision,
} from "@sidereal/sim/component-catalogs";
/** Presentation-only propulsion art: original fitted envelopes and actuator definitions stay intact. */
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import {
  buildShipComponentCatalog,
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISIONS,
  type ShipComponentCatalogRevision,
} from "@sidereal/content/ship-components-source";
import type { AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import type {
  ComponentPlacement,
  DressedShip,
  DressView,
} from "@sidereal/sim/ship-dresser";
import type { AuthoredInstanceInput } from "./wayfarer-authored-study";
import { hasPlacedPilotChair } from "./authored-template-objects";
import { plainPartId } from "@sidereal/content/technology";
import {
  basisMatrix,
  componentMatrix,
  mountRotation,
  multiply,
  type MountSocket,
} from "./frames";

export const TEMPLATE_MAIN_ENGINE_PIECE = "engine.pod.w2.4.l5.z-0.75_1.6";
export const TEMPLATE_RCS_PIECE: AuthoredStudyPiece & { base: string } = {
  id: "engine.rcs.md.wayfarer-r001",
  file: "rcs.md.glb",
  base: "/assets/ship-study/wayfarer-authored-r001/",
  sha256: "9e7f2d54f90e3d5f0cd0e1900b6d76f9534e33c9552abe21ce6dd7e7b50eda51",
  triangles: 2570,
  frame: "piece-local",
  boundsMin: [-0.625, -1, -0.5625],
  boundsMax: [0.625, 0, 0.5625],
  materials: [
    "primary",
    "secondary",
    "accent",
    "trim",
    "metal",
    "rubber",
    "rcs_lens",
  ],
};
const BASE = "/assets/ship-study/wayfarer-authored-r001/";
const MAIN_KINDS = new Set(["ion-drive", "thrust-block", "resonance-drive"]);
const catalogs = new Map<
  ShipComponentCatalogRevision,
  ReadonlyMap<string, ShipComponentDefinition>
>();
function definitions(
  catalog: PrefabComponentCatalog,
): ReadonlyMap<string, ShipComponentDefinition> | null {
  const composed = composedShipComponentCatalog(catalog.revision);
  const revision = SHIP_COMPONENT_CATALOG_REVISIONS.find((r) =>
    composed
      ? r === catalogBaseRevision(catalog.revision)
      : catalog.revision === `${SHIP_COMPONENT_CATALOG_ID}@${r}`,
  );
  // A composed/custom definition must supply its own compatible art. Never infer its envelope from current stats.
  if (revision === undefined) return null;
  let result = catalogs.get(revision);
  if (!result) {
    result = new Map(
      buildShipComponentCatalog(revision).components.map((c) => [c.id, c]),
    );
    catalogs.set(revision, result);
  }
  if (!composed) return result;
  // Registry tuning alone does not orphan every unchanged socket on a ship.
  // Custom frames or dimensions still require their own compatible art.
  const compatible = new Map<string, ShipComponentDefinition>();
  for (const entry of composed.components) {
    const base = result.get(entry.id);
    if (
      base &&
      base.family === entry.family &&
      base.kind === entry.kind &&
      base.mount.frame === entry.mount.frame &&
      JSON.stringify(base.mount.cells) === JSON.stringify(entry.mount.cells) &&
      JSON.stringify(base.mount.envelopeM) ===
        JSON.stringify(entry.mount.envelopeM)
    )
      compatible.set(entry.id, entry);
  }
  return compatible;
}
function socketOf(c: ComponentPlacement): MountSocket {
  const mount = c.placement.mount;
  return mount.attach === "face"
    ? c.placement.rear
      ? "rear"
      : "face"
    : mount.attach;
}

/** Study pods use +X fore/+Y port; RCS is already in component +X starboard/+Y fore axes.
 * Fit the entire source bounds to the ORIGINAL component envelope, before socket rotation and yaw. */
export function fittedPropulsionMatrix(
  piece: Pick<AuthoredStudyPiece, "boundsMin" | "boundsMax">,
  definition: Pick<ShipComponentDefinition, "kind" | "mount">,
  component: ComponentPlacement,
): number[][] {
  const min = piece.boundsMin,
    max = piece.boundsMax,
    [lo, hi] = definition.mount.envelopeM;
  const source = max.map((v, i) => v - min[i]),
    target = hi.map((v, i) => v - lo[i]);
  if ([...source, ...target].some((v) => !Number.isFinite(v) || v <= 0))
    throw Error("Invalid native propulsion envelope");
  const center = min.map((v, i) => (v + max[i]) / 2),
    dest = lo.map((v, i) => (v + hi[i]) / 2);
  const main = MAIN_KINDS.has(definition.kind);
  const sx = target[0] / source[main ? 1 : 0],
    sy = target[1] / source[main ? 0 : 1],
    sz = target[2] / source[2];
  const fit = main
    ? basisMatrix(
        [0, sy, 0],
        [-sx, 0, 0],
        [0, 0, sz],
        [
          dest[0] + sx * center[1],
          dest[1] - sy * center[0],
          dest[2] - sz * center[2],
        ],
      )
    : basisMatrix(
        [sx, 0, 0],
        [0, sy, 0],
        [0, 0, sz],
        [
          dest[0] - sx * center[0],
          dest[1] - sy * center[1],
          dest[2] - sz * center[2],
        ],
      );
  const placed = multiply(
    multiply(fit, mountRotation(definition.mount.frame, socketOf(component))),
    componentMatrix(
      component.placement.anchor,
      component.placement.anchorZ / 16,
      component.placement.quarterTurns,
    ),
  );
  return Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: 4 }, (_, c) => placed[c * 4 + r]),
  );
}
export interface TemplatePropulsionInstance extends AuthoredInstanceInput {
  view: DressView;
  region: string;
}
type MountedPiece = AuthoredStudyPiece & {
  base: string;
  exits?: readonly (readonly number[])[];
};
export interface TemplatePropulsionPlan {
  pieces: MountedPiece[];
  instances: TemplatePropulsionInstance[];
  replacedMounts: Set<string>;
}

export function authoredTemplatePropulsion(
  dressed: DressedShip,
  pieces: ReadonlyMap<string, AuthoredStudyPiece>,
  catalog: PrefabComponentCatalog,
  kit?: import("./ship-view").LocalTemplate["pieces"],
  exteriorOnly = false,
): TemplatePropulsionPlan {
  const result: TemplatePropulsionPlan = {
      pieces: [],
      instances: [],
      replacedMounts: new Set(),
    },
    defs = definitions(catalog);
  if (!defs) return result;
  const used = new Map<string, MountedPiece>(),
    placedChair = hasPlacedPilotChair(dressed);
  for (const component of dressed.components) {
    // The kit's helm is a chair with screens. Behind a chair of the ship's own it is a desk, see
    // `authoredInteriorComponentPiece`.
    if (placedChair && component.component === "console.navigation.sm")
      continue;
    // Every technology of a part has the place and the outline of the plain one.
    const definition = defs.get(plainPartId(component.component));
    if (!definition || !catalog.get(component.component)) continue;
    const p = component.placement;
    // Edge leaves are separate animated nodes. A static model would seal open doors.
    if (
      p.mount.attach === "edge" ||
      (exteriorOnly && p.mount.attach === "interior")
    )
      continue;
    const drive = definition.family === "propulsion";
    const reactor = definition.kind === "reactor";
    const prefix = reactor ? "" : drive ? "drive." : "module.";
    const own = prefix + component.component,
      id = kit?.has(own) ? own : prefix + definition.id;
    const local = kit?.get(id);
    if (local) {
      const [lo, hi] = definition.mount.envelopeM;
      used.set(id, {
        id,
        base: "",
        file: id + ".glb",
        frame: "piece-local",
        boundsMin: [...lo],
        boundsMax: [...hi],
        materials: [],
        sha256: local.sha256,
        triangles: local.triangles,
        exits: local.exits,
      });
      // These meshes are already authored in their exact socket frame. Preserve
      // the mounting plane, outlet positions and proportions on every rotation.
      const placed = multiply(
        mountRotation(definition.mount.frame, socketOf(component)),
        // The reactor drum runs longitudinally along the machinery bay.
        componentMatrix(
          p.anchor,
          p.anchorZ / 16,
          reactor ? (p.quarterTurns + 1) % 4 : p.quarterTurns,
        ),
      );
      result.instances.push({
        object:
          (drive ? "propulsion:" : reactor ? "core:" : "mount:") +
          component.mount,
        piece: id,
        role: "equipment",
        view: component.view,
        region: reactor
          ? "core:" + component.mount
          : (p.host ?? definition.family),
        matrix: Array.from({ length: 4 }, (_, r) =>
          Array.from({ length: 4 }, (_, c) => placed[c * 4 + r]),
        ),
      });
      result.replacedMounts.add(component.mount);
      continue;
    }
    if (!MAIN_KINDS.has(definition.kind) && definition.kind !== "rcs") continue;
    const piece =
      definition.kind === "rcs"
        ? TEMPLATE_RCS_PIECE
        : pieces.get(TEMPLATE_MAIN_ENGINE_PIECE);
    if (!piece)
      throw Error(
        `Missing authored propulsion source: ${TEMPLATE_MAIN_ENGINE_PIECE}`,
      );
    const source = { ...piece, base: BASE };
    used.set(source.id, source);
    result.instances.push({
      object: `propulsion:${component.mount}`,
      piece: piece.id,
      role: "equipment",
      view: component.view,
      region: component.placement.host ?? "propulsion",
      matrix: fittedPropulsionMatrix(piece, definition, component),
    });
    result.replacedMounts.add(component.mount);
  }
  result.pieces = [...used.values()];
  return result;
}
