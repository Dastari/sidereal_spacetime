import { steps } from "../steps";
import type { ShipStructureView } from "../structure/ship";
import {
  replacedByStructure,
  usesPartLooks,
  usesPartsPaint,
  usesShipStructure,
} from "../structure/switch";
import { partLooks } from "./part-looks";
import { openSurfaces } from "../surface/open-surfaces";
import type { ShipRooms, ShipSurfaces } from "../surface/ship-surfaces";
import { setCompactColors } from "../compact-geometry";
import { shipBatchesEnabled, tintShipPaint } from "./ship-palette";
import { structuralDetail, type StructuralFaceMode } from "./structural-detail";
import { routePaint } from "./orbital-route-paint";
import {
  applyOrbitalPortals,
  orbitalPortalPiece,
  portalCrown,
} from "./orbital-portals";
import { orbitalPrints } from "./orbital-print";
import { attachPrints } from "./orbital-print-art";
import { orbitalBatchRegions } from "./orbital-batch";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  PROP_BASE,
  templateAssets,
  templateBytes,
} from "./authored-template-assets";
import {
  AUTHORED_TEMPLATE_KIT_BASE,
  AUTHORED_TEMPLATE_KIT_REVISION,
} from "@sidereal/content/authored-template-kit";
import { type AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import {
  prefabCargoGrids,
  prefabOrigin,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { MOLDED_FINISH_KEY } from "../molded-plastic";
import { canopyShift, hullPaint } from "@sidereal/content/ship-hull-paint";
import {
  componentPaint,
  componentWears,
  shieldEmitterLight,
  shieldEmitterSurface,
  solarCellColour,
} from "@sidereal/content/ship-component-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { ShipKitSlot } from "@sidereal/content/ship-kit";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { createAuthoredAssetLighting } from "../authored-asset-lighting";
import {
  loadAuthoredStudy,
  authoredThemeSlot,
  authoredInstanceMatrix,
  type AuthoredPieceInput,
} from "./wayfarer-authored-study";
import {
  clipAuthoredGeometry,
  authoredProfilePoint,
  cuttingPlanes,
  prefabClipPlanes,
} from "./authored-template-geometry";
import {
  authoredTemplateObjects,
  fittedObjectMatrix,
  authoredTemplateComponents,
} from "./authored-template-objects";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";
import { machineryMotion, playback } from "../orbital-motion";
import {
  cabinProps,
  isCabinPiece,
  fleetComponents,
  fleetFixtures,
  fleetRoof,
} from "./fleet-components";
import { mountExhaust, orbitalExhaust } from "./orbital-exhaust";
import { gunLamps, repaintPlasmaLamp } from "./gun-lamps";
import { storeLights } from "./store-lights";
import { gunPlinth, raisePlate } from "../gun-kit/plinths";
import { fitBedEnds, headroom, wallAllowance } from "./orbital-fit";
import { attachCargoFloor } from "./cargo-floor";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { applyOrbitalBelt, lineCabins } from "./orbital-belt";
import { applyOrbitalRoof } from "./orbital-roof";
import { applyOrbitalShoulders } from "./orbital-shoulder";
import { applyOrbitalBow, bridgeRake, rakeBridgeGeometry } from "./orbital-bow";
import { installedFurnishings } from "./installed-furnishings";
import { orbitalServiceRoutes, orbitalServices } from "./orbital-services";
import { tintCabinBounce } from "./orbital-bounce";
import { deckLampWalls } from "../lamp-walls";
import { bakeOrbitalDeckLighting, berthDye } from "./orbital-deck-light";
import { instanceRepeatedJoints } from "./instanced-joints";
import { orbitalDressing, resolveOrbitalDecor } from "./orbital-dressing";
import { panelLayer } from "./panel-coating";
import { shipPatternLayer } from "./ship-pattern";
import { coatingUV, orbitalSurface } from "./orbital-surface";
import { setMeshRole } from "../mesh-roles";

type ModelColours = WeakMap<PBRMaterial, [Color3, Color3]>;
/** The meshes of a ship for one view. */
interface Bank {
  tag: "deck" | "flight";
  /** The same text means the same meshes. Only for ships built from layers. */
  key?: string;
  room?: string;
  cargoFloor?: ReturnType<typeof attachCargoFloor>;
  footings?: ReturnType<typeof bakeOrbitalDeckLighting>;
  parent: TransformNode;
  loaded: Awaited<ReturnType<typeof loadAuthoredStudy>>;
  lights: ReturnType<typeof createAuthoredAssetLighting>;
  pattern: ReturnType<typeof shipPatternLayer>;
  prints?: ReturnType<typeof attachPrints>;
  structure?: ShipStructureView;
  stop?: () => void;
  /** All lamps that stand still, in one mesh (#2969). */
  lamps?: ReturnType<LampJoin>;
}
type LampJoin = typeof import("../surface/lamp-batch").joinLamps;
export interface AuthoredTemplateView {
  banks: Bank[];
  modelColours: ModelColours;
  surfaces?: ShipSurfaces;
}

/** Native authored surfaces shared by live prefab ships and the editable Shipyard renderer. */
export async function buildAuthoredTemplateView(
  scene: Scene,
  root: TransformNode,
  doc: ShipPrefabDocumentV1,
  dressed: DressedShip,
  options: {
    catalog: PrefabComponentCatalog;
    exteriorOnly?: boolean;
    nativeAccess?: boolean;
    furnishings?: import("@sidereal/content/wayfarer-furnishings").FurnishingOverrides;
    theme: ShipThemeId;
    standinComponents?: boolean;
    playback?: import("../orbital-motion").Playback;
    localTemplate?: import("./ship-view").LocalTemplate;
    installations?: import("./ship-view").DeckInstallations;
    /** The same ship with fewer rooms known. What did not change outside is taken from it. */
    previous?: AuthoredTemplateView;
    /** Lets frames be drawn between the longer steps. */
    pause?: import("../steps").Pause;
  },
) {
  // Distant ships can reuse every asset, so awaiting the files need not
  // yield a browser task. Keep the public proxy up between short slices.
  const breathe =
    options.pause ??
    (options.exteriorOnly
      ? () => new Promise<void>((done) => setTimeout(done))
      : undefined);
  const slice = steps(breathe);
  const plan = compileAuthoredTemplatePlan(doc, {
    catalog: options.catalog,
    nativeAccess: options.nativeAccess,
  });
  if (slice.due()) await slice.rest();
  const review = options.localTemplate;
  // Hull, walls, floors and doors built from layers (#509) take the place of the kit's.
  const layered =
    !review && !options.standinComponents && usesShipStructure(scene, doc);
  // Engines and radiators wear the strong colours of the faction (#885).
  const dressedParts =
    !review && !options.standinComponents && usesPartsPaint(scene, doc);
  const decor = resolveOrbitalDecor(doc, review);
  const level = options.installations?.deckIndex ?? review?.level ?? 0;
  // Assign the same panel layout before fetching art for either the local
  // model or the public exterior. Distant hulls bake from this exterior.
  if (!review && !options.standinComponents && !layered)
    applyOrbitalRoof(doc, plan, fleetRoof, false, dressed.decals);
  const kitParts =
    review ??
    (options.standinComponents
      ? undefined
      : await fleetComponents(
          dressed,
          options.exteriorOnly,
          !layered && doc.edges.some((e) => e.type === "canopy"),
          doc.authoredGameplay || layered
            ? undefined
            : new Set(
                plan.interiors[0]?.doors
                  .filter((d) => !d.exterior)
                  .map((d) => orbitalPortalPiece(d.type)),
              ),
          layered
            ? undefined
            : new Set(
                plan.instances
                  .filter((r) => r.role === "roof")
                  .map((r) => r.piece),
              ),
        ));
  const { kit, props, lighting } = await templateAssets();
  // New shapes for some of the outside parts.
  const looks =
    dressedParts && kitParts && usesPartLooks(scene)
      ? await partLooks(kitParts.pieces)
      : undefined;
  const equipment =
    kitParts && looks?.size
      ? { ...kitParts, pieces: new Map([...kitParts.pieces, ...looks]) }
      : kitParts;
  const rake =
    equipment &&
    !layered &&
    !review?.above &&
    !review?.covered &&
    (review || doc.decks.length === 1)
      ? bridgeRake(doc, !level)
      : undefined;
  if (equipment && !layered) applyOrbitalBow(doc, plan, equipment.pieces);
  if (equipment && !layered && !review?.services && !doc.authoredGameplay)
    applyOrbitalPortals(plan, dressed, equipment.pieces);
  if (review) {
    applyOrbitalBelt(doc, plan, review.pieces, review.level);
    applyOrbitalRoof(doc, plan, review.pieces, review.covered, dressed.decals);
    applyOrbitalShoulders(doc, plan, review.pieces, review.above);
  } else if (!options.exteriorOnly && !layered) lineCabins(plan);
  const propMap = new Map(
    props.pieces.map((p) => [
      p.id,
      { ...p, triangles: review?.pieces.get(p.id)?.triangles ?? p.triangles },
    ]),
  );
  for (const piece of cabinProps()) propMap.set(piece.id, piece);
  const infusion = review?.pieces.get("medical.infusion");
  if (infusion)
    propMap.set("medical.infusion", {
      id: "medical.infusion",
      file: "medical.infusion.glb",
      frame: "piece-local",
      boundsMin: [-0.425, 0, 0],
      boundsMax: [0.425, 0.194, 0.451],
      triangles: infusion.triangles,
      sha256: infusion.sha256,
      materials: [],
    });
  const propulsion = options.standinComponents
    ? { pieces: [], instances: [], replacedMounts: new Set<string>() }
    : authoredTemplatePropulsion(
        dressed,
        propMap,
        options.catalog,
        equipment?.pieces,
        options.exteriorOnly || review?.services,
      );
  let replacedReactorObjects = false;
  const objectRows =
    options.exteriorOnly || options.standinComponents || review?.services
      ? []
      : [
          ...authoredTemplateObjects(dressed, propMap, options.furnishings),
          ...authoredTemplateComponents(dressed, propMap, !!review).filter(
            (row) =>
              !propulsion.replacedMounts.has(row.object.slice("mount:".length)),
          ),
        ];
  if (
    equipment &&
    !review?.services &&
    !options.exteriorOnly &&
    !options.standinComponents
  ) {
    // Furnished rooms can also request a decorative machine without a functional mount.
    if (equipment.pieces.has("reactor.lg")) {
      replacedReactorObjects = true;
      for (const [index, o] of dressed.objects.entries()) {
        if (o.designId !== "shipyard.equipment.reactor") continue;
        const object = "core:fixture:" + index;
        objectRows.push({
          piece: "reactor.lg",
          object,
          region: object,
          role: "equipment",
          view: "deck",
          matrix: fittedObjectMatrix(
            { boundsMin: [-1.862, -1.015, 0], boundsMax: [1.862, 1.097, 2.1] },
            [o.at[0] + o.size[0] / 2, o.at[1] + o.size[1] / 2],
            [o.size[0] - wallAllowance, o.size[1] - wallAllowance],
            Math.min(o.heightTexels * TEXEL, headroom),
            o.size[0] >= o.size[1] ? 1 : 0,
            G.deck.floorTopTexels * TEXEL,
          ),
        });
      }
    }
  }
  const fittings = options.installations?.furnishings;
  let occupied = dressed;
  if (
    fittings?.length &&
    !doc.authoredGameplay &&
    !review?.services &&
    !options.exteriorOnly &&
    !options.standinComponents
  ) {
    const { rows, reservations } = installedFurnishings(
      doc,
      fittings,
      propMap,
      level,
    );
    if (doc.decks.length > 1)
      for (const { index } of doc.decks)
        if (index !== level)
          objectRows.push(
            ...installedFurnishings(doc, fittings, propMap, index).rows,
          );
    objectRows.push(...rows);
    occupied = { ...dressed, objects: [...dressed.objects, ...reservations] };
  }
  if (
    decor &&
    !options.exteriorOnly &&
    !options.standinComponents &&
    plan.interiors[0]
  ) {
    objectRows.push(
      ...orbitalDressing(
        doc,
        occupied,
        plan.interiors[0],
        propMap,
        decor.seed,
        decor.placement,
      ),
    );
  }
  if (review?.stair && !options.exteriorOnly) {
    const {
      at: [x, y],
      upper,
    } = review.stair;
    if (upper) {
      const hole = new Set<string>();
      for (let i = x; i < x + 4; i++)
        for (let j = y; j < y + 2; j++) hole.add(i + "," + j);
      plan.instances = plan.instances.filter((r) => {
        const cell = /:tile[0-9]+:([^:]+):(floor|base)$/.exec(r.object)?.[1];
        return !cell || !hole.has(cell);
      });
    } else if (!review.services)
      objectRows.push({
        piece: "access.stair",
        object: "stair:up",
        role: "equipment",
        view: "deck",
        region: "stair",
        matrix: [
          [1, 0, 0, x],
          [0, 1, 0, y],
          [0, 0, 1, 3 / 16],
          [0, 0, 0, 1],
        ],
      });
  }
  if (review?.services && plan.interiors[0]) {
    // Interior jambs come from the retained door kit, independently of the
    // partitions. Keep exterior hatch surrounds at the hull openings.
    const hatches = plan.interiors[0].doors.filter((d) => d.exterior);
    for (const row of dressed.kit) {
      if (
        row.piece.startsWith("int.door.") &&
        !hatches.some((d) => d.a[0] === row.x && d.a[1] === row.y)
      )
        plan.excludedLegacyInstances.push(row);
    }
    plan.instances = plan.instances.filter(
      (row) =>
        row.role !== "floor" &&
        row.role !== "wall" &&
        !(row.role === "glass" && row.region.startsWith("interior:")) &&
        row.role !== "beam" &&
        row.role !== "post",
    );
    const routes = options.installations?.servicePipes;
    objectRows.push(
      ...(routes !== undefined
        ? orbitalServiceRoutes(doc, routes, review.pieces, level)
        : orbitalServices(
            doc,
            dressed,
            plan.interiors[0],
            review.stair?.upper ? review.stair.at : undefined,
            review.serviceEdits,
          )),
    );
  }
  const source = new Map<string, AuthoredStudyPiece & { base: string }>([
    ...kit.pieces.map(
      (p) => [p.id, { ...p, base: AUTHORED_TEMPLATE_KIT_BASE }] as const,
    ),
    ...Array.from(
      propMap.values(),
      (p) => [p.id, { ...p, base: PROP_BASE }] as const,
    ),
    ...propulsion.pieces.map((p) => [p.id, p] as const),
  ]);
  // Only replace known structural sources. Keep the same frames, clipping, roles and
  // placement plan. importAuthoredSource checks the bytes against the replacement pin.
  const local = new Map<string, Uint8Array>();
  for (const { id } of propulsion.pieces) {
    const replacement = equipment?.pieces.get(id);
    if (replacement) local.set(id, replacement.bytes);
  }
  const replacements = review
    ? new Map([
        ...review.pieces,
        ...(await fleetFixtures(
          objectRows.filter(({ piece }) => isCabinPiece(piece)),
        )),
      ])
    : await fleetFixtures(objectRows);
  for (const piece of [...kit.pieces, ...propMap.values()]) {
    const replacement = replacements.get(piece.id);
    if (!replacement) continue;
    source.set(piece.id, {
      ...piece,
      sha256: replacement.sha256,
      triangles: replacement.triangles,
      base: "",
    });
    local.set(piece.id, replacement.bytes);
  }
  if (equipment)
    for (const [id, p] of equipment.pieces) {
      if (!/^(bow|upper|marking|access|utility|belt|dorsal|reactor)\./.test(id))
        continue;
      const bounds: [number, number, number][] = id.startsWith("reactor.")
        ? [
            [-1.9, -1.9, 0],
            [1.9, 1.9, 37 / 16],
          ]
        : id.startsWith("dorsal.")
          ? [
              [0, 0, -0.17],
              [1, 1, 0.62],
            ]
          : id.startsWith("utility.")
            ? [
                [0, 0, 0],
                [1, 1, 0.16],
              ]
            : id === "access.passage" || id === "access.seal"
              ? [
                  [0, 0, 0],
                  [2, 0.375, 1.5625],
                ]
              : id === "access.stair"
                ? [
                    [0, 0, 0],
                    [4.01, 2, 3.7],
                  ]
                : id.startsWith("marking.")
                  ? [
                      [0, 0, 0],
                      [1, 0.15, 0.004],
                    ]
                  : [
                      [0, -0.25, 0],
                      [1, 0.43, 1],
                    ];
      source.set(id, {
        id,
        file: id + ".glb",
        base: "",
        frame: "piece-local",
        boundsMin: bounds[0],
        boundsMax: bounds[1],
        triangles: p.triangles,
        sha256: p.sha256,
        materials: [],
      });
      local.set(id, p.bytes);
    }
  const panels = review?.panels && panelLayer(scene, review.panels);
  const finish = equipment ? orbitalSurface(scene, equipment.maps) : undefined;
  const origin = prefabOrigin(doc),
    // Lamps of the kit's walls still light what stands beside them.
    fixed = layered
      ? plan.instances.filter((r) => !replacedByStructure(r))
      : plan.instances,
    rows = [...fixed, ...objectRows, ...propulsion.instances];
  // Nested builders share this clock. A yield for a loaded model also
  // starts a fresh slice for the next piece of structure.
  const previous = options.previous,
    pause = breathe && slice.rest;
  // Only visiting a changed layout needs separate batches. Keep the split
  // through the last reveal, when there are no anonymous rooms left.
  const split =
    layered &&
    !options.exteriorOnly &&
    (doc.rooms.some((r) => r.id.startsWith("unseen-")) ||
      previous?.banks.some((b) => b.room !== undefined));
  const loose = split && new Set<(typeof rows)[number]>(objectRows);
  const cells = doc.rooms.filter((r) => r.deck === level);
  const walls = options.exteriorOnly
    ? undefined
    : deckLampWalls(
        plan.interiors.find((d) => d.deck === level),
        origin,
      );

  // Its solid parts in one material (#2969), when that is switched on. Rooms stay the same ones as in the view before.
  const regions = new Map(rows.map((r) => [r.object, r.region])),
    shipRooms: ShipRooms = {
      of: (object) => regions.get(object),
      kind: (room) => doc.rooms.find((r) => r.id === room)?.type,
    },
    surfaces =
      review || options.exteriorOnly
        ? undefined
        : (previous?.surfaces?.share(shipRooms) ??
          (await openSurfaces(scene, shipRooms)));
  const banks: Bank[] = [],
    /** Still owned by `previous`, until this view takes its place. */
    borrowed = new Set<Bank>();
  let jacket: PBRMaterial | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    jacket?.dispose();
    for (const b of banks) {
      if (borrowed.has(b)) continue;
      b.stop?.();
      b.lamps?.dispose();
      b.lights.dispose();
      b.structure?.dispose();
      b.loaded.dispose();
      b.parent.dispose();
    }
    surfaces?.dispose();
  };
  async function* batches() {
    for (const tag of options.exteriorOnly
      ? (["flight"] as const)
      : (["deck", "flight"] as const)) {
      const all = rows.filter((r) => r.view === "both" || r.view === tag),
        decals = dressed.decals.filter(
          ({ view }) => view === "both" || view === tag,
        ),
        layers = layered ? await import("../structure/ship") : undefined,
        planned = layers?.planShipStructure(scene, doc, options.catalog, tag, {
          theme: options.theme,
          deck: level,
        }),
        full =
          split && tag === "deck" ? await planned!.buildAhead() : undefined;
      if (!full || !loose) {
        yield {
          tag,
          instances: all,
          room: "",
          batch: undefined,
          planned,
          layers,
          decals,
        };
        continue;
      }
      // Furnishings carry their room. Components carry a socket instead and use their position.
      const groups = new Map<string, typeof all>([["", []]]);
      for (const room of cells) groups.set(room.id, []);
      for (const row of all) {
        const x = row.matrix[0][3],
          y = row.matrix[1][3];
        const room = loose.has(row)
          ? (cells.find((r) => r.id === row.region) ??
            cells.find(
              ({ rect: [a, b, c, d] }) => x >= a && x < c && y >= b && y < d,
            ))
          : undefined;
        groups.get(room?.id ?? "")!.push(row);
      }
      // Revealing an airlock adds keep-clear stripes on the adjoining
      // floors. Keep this paint separate so neither neighbour is rebuilt.
      const paint = full.layers.filter(
        (layer) => layer.part === "floor.mark" || layer.part === "floor.band",
      );
      const marks = new Set(paint);
      const zones = new Set(paint.map((layer) => layer.zone));
      if (paint.length) groups.set(":floor-marks", []);
      for (const [room, instances] of groups) {
        const marking = room === ":floor-marks";
        const owns = (zone: string) =>
          room ? zone === room : !groups.has(zone) || zone === "";
        const batch = {
          ...full,
          layers: marking
            ? paint
            : full.layers.filter((l) => !marks.has(l) && owns(l.zone)),
          lamps: full.lamps.filter((l) =>
            marking ? zones.has(l.zone) : owns(l.zone),
          ),
          ...(room ? { hood: undefined, signs: [], names: [] } : {}),
        };
        yield {
          tag,
          instances,
          room,
          batch,
          planned,
          layers,
          decals: room ? [] : decals,
        };
      }
    }
  }
  try {
    for await (const {
      tag,
      instances,
      room,
      batch,
      planned,
      layers,
      decals,
    } of batches()) {
      if (slice.due()) await slice.rest();
      const key = batch
          ? JSON.stringify([
              room,
              batch.layers,
              batch.lamps,
              instances,
              batch.hood,
              batch.signs,
              batch.names,
              decals,
              // The deck shell carries the marked floor of all cargo rooms.
              room ? undefined : prefabCargoGrids(doc, level),
            ])
          : planned && JSON.stringify([planned.key, instances, decals]),
        kept =
          key && previous?.banks.find((b) => b.tag === tag && b.key === key);
      if (kept) {
        borrowed.add(kept);
        banks.push(kept);
        continue;
      }
      const parent = new TransformNode(
        `authored-template:${doc.id}:${tag}` + (room ? ":" + room : ""),
        scene,
      );
      parent.parent = root;
      parent.setEnabled(false);
      const rest = async () => {
        if (slice.due()) await slice.rest();
        if (parent.isDisposed() || scene.isDisposed)
          throw Error("Authored view load cancelled");
      };
      let loaded: Awaited<ReturnType<typeof loadAuthoredStudy>> | undefined;
      let structure: ShipStructureView | undefined;
      try {
        await rest();
        const required = [...new Set(instances.map((r) => r.piece))].map(
          (id) => {
            const piece = source.get(id);
            if (!piece) throw Error(`Incomplete authored template kit: ${id}`);
            return piece;
          },
        );
        const byObject = new Map(plan.instances.map((r) => [r.object, r]));
        // Track sealed deck-underfloor plates, permanently roofed wing volumes,
        // and exterior windows/skylights so hidden-face culling never removes a
        // face visible through windows, EVA cutout circles, lifted floors,
        // ship-builder bare hull tiles, or explicit damage cuts (#626).
        const hasOpenCut = !!review?.services || !!review?.stair?.upper;
        const solidFloors = new Set(
          plan.instances
            .filter(
              (r) => r.object.endsWith(":floor") && !r.piece.includes("grate"),
            )
            .map((r) => r.object.slice(0, -":floor".length)),
        );
        const flightRoofs = new Set(
          plan.instances
            .filter(
              (r) =>
                r.object.endsWith(":roof") &&
                (r.view === "both" || r.view === "flight"),
            )
            .map((r) => r.object.slice(0, -":roof".length)),
        );
        const volStats = new Map<
          string,
          { base: number; permRoof: number; deckFloor: number; glass: number }
        >();
        const exteriorGlass: [number, number][] = [];
        for (const r of rows) {
          const v = r.region.split(":")[0];
          const s = volStats.get(v) ?? {
            base: 0,
            permRoof: 0,
            deckFloor: 0,
            glass: 0,
          };
          if (r.object.endsWith(":base")) {
            s.base++;
            const prefix = r.object.slice(0, -":base".length);
            if (!flightRoofs.has(prefix))
              exteriorGlass.push([r.matrix[0][3], r.matrix[1][3]]);
          }
          if (r.object.endsWith(":roof") && r.view === "both") s.permRoof++;
          if (r.view === "deck" && r.role === "floor") s.deckFloor++;
          if (
            r.role === "glass" ||
            r.piece.includes("canopy") ||
            r.piece.includes("bow.glass")
          ) {
            s.glass++;
            if (r.view === "both" || r.view === "flight")
              exteriorGlass.push([r.matrix[0][3], r.matrix[1][3]]);
          }
          volStats.set(v, s);
        }
        const sealedVolumes = new Set(
          [...volStats.entries()]
            .filter(
              ([, s]) =>
                s.base > 0 &&
                s.permRoof === s.base &&
                s.deckFloor === 0 &&
                s.glass === 0,
            )
            .map(([v]) => v),
        );
        const nearExteriorGlass = (row: (typeof rows)[number]) => {
          const x = row.matrix[0][3];
          const y = row.matrix[1][3];
          for (const [gx, gy] of exteriorGlass) {
            const dx = x - gx;
            const dy = y - gy;
            if (dx * dx + dy * dy <= 100) return true;
          }
          return false;
        };
        const hasRotor = (id: string) => {
          if (!id.startsWith("reactor.")) return false;
          const bytes = local.get(id);
          if (!bytes || bytes.length < 28) return false;
          const jsonLen = new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
          ).getUint32(12, true);
          if (20 + jsonLen > bytes.length) return false;
          return new TextDecoder()
            .decode(bytes.subarray(20, 20 + jsonLen))
            .includes('"rotor"');
        };
        loaded = await loadAuthoredStudy(
          scene,
          required,
          instances,
          { ...props.palette, ...kit.palette },
          origin,
          (p: AuthoredPieceInput) => {
            const data = local.get(p.id);
            if (data) return Promise.resolve(data);
            const s = source.get(p.id)!;
            return templateBytes(s.base + p.file);
          },
          {
            // Remote exteriors have no local-light receivers. Keeping cabin
            // regions here fragments one opaque material into hundreds of
            // draw submissions per hull. Native channels and placement ranges
            // stay intact; blended surfaces keep the loader's depth sorting.
            batchRegions: options.exteriorOnly
              ? undefined
              : orbitalBatchRegions(
                  instances,
                  local,
                  (id) =>
                    !!lighting.get(source.get(id)!.sha256)?.sockets.length,
                  hasRotor,
                ),
            assetLighting: lighting,
            // The outside keeps its materials for now.
            surfaces: tag === "deck" ? surfaces : undefined,
            gunLamps: !options.exteriorOnly,
            themed: true,
            paintKit: !review && shipBatchesEnabled(scene) ? local : undefined,
            named: dressedParts
              ? (piece, name) => componentWears(doc.theme, piece, name)
              : undefined,
            mergeStaticSolid: tag === "flight",
            mergeDeckStatic: tag === "deck" && !review && !options.exteriorOnly,
            reuseSources: true,
            pause,
            parent,
            transformGeometry: (row, geometry, transform, materialName) => {
              const modifier = byObject.get(row.object);
              // Only the native kit states exact bounds for its pieces.
              const structure = !review && !local.has(row.piece);
              const planes = modifier?.clipPlanes ?? [];
              const cuts =
                structure && !modifier?.verticalProfile
                  ? cuttingPlanes(source.get(row.piece)!, row.matrix, planes)
                  : planes;
              // Diagonal corner-miter planes on straight hull walls meet the
              // adjacent wall and corner column face-to-face, so internal hidden
              // triangles stay sealed; only non-miter cuts keep internal faces.
              const exposesInterior =
                cuts.length > 0 &&
                !(
                  row.piece.startsWith("hull.straight.") &&
                  !modifier?.verticalProfile &&
                  cuts.every(
                    (p) =>
                      Math.abs(p[2]) < 1e-6 &&
                      Math.abs(p[0]) > 1e-6 &&
                      Math.abs(p[1]) > 1e-6,
                  )
                );
              let faceMode: StructuralFaceMode = "all";
              if (structure && !hasOpenCut) {
                const vol = modifier?.region.split(":")[0] ?? "";
                if (
                  row.piece.startsWith("hull.straight.") &&
                  modifier &&
                  (tag === "flight"
                    ? !nearExteriorGlass(modifier)
                    : sealedVolumes.has(vol))
                ) {
                  faceMode = "hull-exterior";
                } else if (tag === "deck" && row.object.endsWith(":base")) {
                  const prefix = row.object.slice(0, -":base".length);
                  if (solidFloors.has(prefix) || sealedVolumes.has(vol))
                    faceMode = "base-underside";
                } else if (
                  tag === "deck" &&
                  row.object.endsWith(":floor") &&
                  row.piece === "floor.square.plate"
                ) {
                  faceMode = "floor-top";
                }
              }
              if (structure)
                geometry = structuralDetail(
                  scene,
                  row.piece,
                  materialName,
                  geometry,
                  exposesInterior,
                  faceMode,
                );
              if (
                row.object === "mount:tractor-p" &&
                doc.rooms.some((r) => r.tallHold)
              )
                transform = transform.multiply(Matrix.Translation(0, 2.94, 0));
              const plinth =
                row.object.startsWith("mount:") &&
                gunPlinth(doc.id, row.object.slice("mount:".length));
              if (plinth) {
                if (materialName.includes("~"))
                  transform = transform.multiply(
                    Matrix.Translation(0, plinth, 0),
                  );
                else geometry = raisePlate(geometry, plinth);
              }
              if (geometry.uvs && local.has(row.piece)) {
                geometry = {
                  ...geometry,
                  uvs: coatingUV(
                    row.piece,
                    materialName,
                    geometry.uvs,
                    geometry.positions,
                    row.matrix,
                    geometry.normals,
                  ),
                };
              }
              if (materialName === "primary" && local.has(row.piece)) {
                const positions = fitBedEnds(row.piece, geometry.positions);
                if (positions !== geometry.positions)
                  geometry = { ...geometry, positions };
              }
              if (
                row.object.startsWith("portal:") &&
                materialName === "secondary"
              ) {
                geometry = {
                  ...geometry,
                  positions: portalCrown(geometry.positions),
                };
              }
              const swept =
                rake &&
                modifier &&
                (row.piece.startsWith("bow.") || row.role === "roof") &&
                modifier.matrix[0][3] +
                  Math.abs(modifier.matrix[0][0]) +
                  Math.abs(modifier.matrix[0][1]) >=
                  rake.start;
              if (!swept && !cuts.length && !modifier?.verticalProfile)
                return { geometry, transform };
              const clipped = clipAuthoredGeometry(
                geometry,
                transform,
                prefabClipPlanes(cuts, origin),
                modifier?.verticalProfile,
                origin,
              );
              return {
                geometry: swept
                  ? rakeBridgeGeometry(clipped, rake, origin[0])
                  : clipped,
                transform: Matrix.Identity(),
              };
            },
          },
        );
        // Preserve the deck-only placement classification after material batching.
        // A cutaway removes the roof from the camera, not from the lighting model.
        const cabinObjects = new Set(
          instances
            .filter((r) => r.view === "deck" && r.role !== "roof")
            .map((r) => r.object),
        );
        for (const mesh of loaded.meshes) {
          if (
            tag === "deck" &&
            mesh.metadata.authoredStudy.placementRanges.some(
              (r: { object: string }) => cabinObjects.has(r.object),
            )
          )
            mesh.metadata.sheltered = true;
          mesh.parent = parent;
          if (
            finish &&
            !mesh.metadata.surface &&
            mesh.material instanceof PBRMaterial &&
            mesh.metadata.authoredStudy.placementRanges.every(
              (range: { piece: string }) => local.has(range.piece),
            )
          ) {
            finish(mesh, mesh.material, tag);
            panels?.apply(mesh, mesh.material);
          }
          if (review?.services && options.installations?.servicePipes?.length) {
            const indices = mesh.getIndices();
            const colours =
              indices &&
              routePaint(
                mesh.metadata.authoredStudy.placementRanges,
                indices,
                mesh.getTotalVertices(),
              );
            if (colours) {
              if (!jacket) {
                jacket = new PBRMaterial("Service insulation", scene);
                jacket.metallic = 0.12;
                jacket.roughness = 0.37;
              }
              setCompactColors(mesh, colours);
              mesh.material = jacket;
            }
          }
          mesh.isPickable = false;
          mesh.metadata.roleRanges =
            mesh.metadata.authoredStudy.placementRanges.map(
              (r: {
                role: string;
                indexStart: number;
                indexCount: number;
              }) => ({
                role: r.role,
                first: r.indexStart,
                count: r.indexCount,
              }),
            );
          const ranges = mesh.metadata.authoredStudy.placementRanges as {
            role: string;
          }[];
          setMeshRole(
            mesh,
            ranges.every((r) => r.role === "floor")
              ? "floor"
              : ranges.every((r) => r.role === "equipment")
                ? "equipment"
                : "hull",
          );
        }
        const sockets = options.exteriorOnly
          ? []
          : instances.flatMap((row) => {
              const piece = source.get(row.piece)!,
                asset = lighting.get(piece.sha256);
              if (!asset?.sockets.length) return [];
              const matrix = Matrix.FromArray(
                authoredInstanceMatrix(piece.frame, row.matrix, origin),
              );
              const modifier = byObject.get(row.object);
              const profile = modifier?.verticalProfile;
              const clipping = prefabClipPlanes(
                modifier?.clipPlanes ?? [],
                origin,
              );
              // Bake the complete geometry transform, including shear, rather than decomposing it.
              const sockets = asset.sockets.map((socket) => {
                let position = Vector3.TransformCoordinates(
                  Vector3.FromArray(Array.from(socket.position)),
                  matrix,
                );
                let direction =
                  socket.direction &&
                  Vector3.TransformNormal(
                    Vector3.FromArray(Array.from(socket.direction)),
                    matrix,
                  );
                if (profile) {
                  const warped = authoredProfilePoint(
                    position,
                    profile,
                    origin,
                  );
                  position = warped.position;
                  if (direction)
                    direction = Vector3.TransformNormal(
                      direction,
                      warped.jacobian,
                    );
                }
                return {
                  ...socket,
                  position: position.asArray(),
                  ...(direction
                    ? { direction: direction.normalize().asArray() }
                    : {}),
                };
              });
              const retainedSockets = sockets.filter((s) =>
                clipping.every(
                  (p) =>
                    p[0] * s.position[0] +
                      p[1] * s.position[1] +
                      p[2] * s.position[2] +
                      p[3] >=
                    -1e-8,
                ),
              );
              if (!retainedSockets.length) return [];
              return [
                {
                  id: row.object,
                  matrix: Matrix.Identity().asArray(),
                  asset: { ...asset, sockets: retainedSockets },
                  receivers: loaded!.meshes.filter((m) => {
                    if (
                      m.metadata.authoredStudy.receiverRegion ===
                      `${row.role}:${row.region}`
                    )
                      return true;
                    if (row.object.startsWith("propulsion:")) return false;
                    if (
                      !m.metadata.authoredStudy.placementRanges.every(
                        (r: { role: string }) => r.role === "floor",
                      )
                    )
                      return false;
                    const bounds = m.getBoundingInfo().boundingBox;
                    // Spatially bounded source sockets respect the floor's independent culling chunks.
                    return retainedSockets.some((socket) => {
                      const p = Vector3.FromArray(socket.position);
                      return (
                        Vector3.DistanceSquared(
                          p,
                          Vector3.Clamp(p, bounds.minimum, bounds.maximum),
                        ) <=
                        socket.range ** 2
                      );
                    });
                  }),
                },
              ];
            });
        const prints =
          review && !review.services && !options.standinComponents
            ? attachPrints(
                parent,
                orbitalPrints(
                  doc,
                  plan,
                  tag,
                  decor?.seed,
                  objectRows,
                  dressed.components,
                ),
                origin,
                doc,
                review,
              )
            : undefined;
        const lights = createAuthoredAssetLighting(scene, parent, sockets);
        if (review && !review.services && !review.gameplay)
          orbitalExhaust(
            parent,
            doc,
            options.catalog,
            propulsion,
            tag,
            review.playback,
          );
        const controls = review?.playback ?? options.playback ?? playback();
        if (layers) {
          await rest();
          const prepared = await planned!.prepare(
            batch,
            !!decals,
            !!surfaces && tag === "deck",
          );
          if (parent.isDisposed() || scene.isDisposed)
            throw Error("Authored view load cancelled");
          const built = prepared ? undefined : (batch ?? planned!.build()),
            drawn =
              built &&
              pause &&
              (await (
                await import("../structure/draw")
              ).drawAhead(built.layers, pause));
          await rest();
          structure = layers.createShipStructure(
            scene,
            parent,
            doc,
            options.catalog,
            tag,
            {
              theme: options.theme,
              controls,
              deck: level,
              decals,
              built,
              planned,
              roomOnly: !!room,
              surfaces: tag === "deck" ? surfaces : undefined,
              lampGroup: room,
              drawn,
              prepared,
            },
          );
          await rest();
        }
        if (
          !options.exteriorOnly &&
          !review &&
          equipment &&
          shipBatchesEnabled(scene)
        ) {
          let jointScope:
            "ship" | "mount" | ((x: number, z: number) => string | undefined) =
            "ship";
          if (tag === "deck") {
            const roomCells = new Map<number, string>();
            for (const room of doc.rooms) {
              if (room.deck !== level) continue;
              const [x0, y0, x1, y1] = room.rect;
              for (let x = x0; x < x1; x++)
                for (let y = y0; y < y1; y++)
                  roomCells.set(x * 65536 + y, room.id);
            }
            const [ox, oy] = origin;
            jointScope = (x, z) =>
              roomCells.get(Math.floor(ox - z) * 65536 + Math.floor(oy - x));
          }
          instanceRepeatedJoints(loaded.meshes, parent, jointScope);
        }
        const motion =
          equipment &&
          machineryMotion(
            loaded.meshes,
            controls,
            undefined,
            tag === "deck" ? walls : undefined,
          );
        const guns = equipment && gunLamps(loaded.meshes, controls);
        const stores = equipment && storeLights(loaded.meshes, controls);
        const observer =
          (motion || guns || stores || prints?.motion) &&
          scene.onBeforeRenderObservable.add(() => {
            if (!parent.isEnabled()) return;
            const dt = scene.getEngine().getDeltaTime() / 1000;
            motion?.(dt);
            guns?.(dt);
            stores?.(dt);
            prints?.motion?.advance(dt, controls);
          });
        banks.push({
          prints,
          tag,
          room: room || undefined,
          key,
          pattern: shipPatternLayer(doc),
          parent,
          loaded,
          lights,
          structure,
          stop: observer
            ? () => {
                scene.onBeforeRenderObservable.remove(observer);
              }
            : undefined,
        });
      } catch (error) {
        structure?.dispose();
        loaded?.dispose();
        parent.dispose();
        throw error;
      }
    }
    const deck = banks.find((b) => b.tag === "deck");
    const footings = banks.flatMap((bank) => {
      if (bank.tag !== "deck" || review?.services) return [];
      if (borrowed.has(bank)) return bank.footings ?? [];
      const cargo =
        bank === deck
          ? (bank.cargoFloor = attachCargoFloor(
              bank.parent,
              doc,
              level,
              origin,
            ))
          : undefined;
      return (bank.footings = bakeOrbitalDeckLighting(
        cargo ? [...bank.loaded.meshes, cargo] : bank.loaded.meshes,
        options.theme,
        {
          plan,
          origin,
          rooms: cells,
          walls: walls ?? [],
          controls: review?.playback ?? options.playback ?? playback(),
          lamps: bank.structure?.cabinLamps,
        },
      ));
    });
    const cargoFloor = deck?.cargoFloor;
    // Surfaces outside the slots keep the model colour or follow the theme, and can change back.
    const modelColours: ModelColours = previous?.modelColours ?? new WeakMap();
    const repaintModel = (material: PBRMaterial, theme: ShipThemeId) => {
      const t = SHIP_THEMES[theme];
      const shift =
        material.name === "glass_canopy"
          ? canopyShift(t, SHIP_THEMES.federation)
          : undefined;
      const colour = shift ? undefined : hullPaint(t, material.name);
      let model = modelColours.get(material);
      if (!model) {
        if (!shift && !colour) return;
        model = [material.albedoColor.clone(), material.emissiveColor.clone()];
        modelColours.set(material, model);
      }
      material.albedoColor.copyFrom(model[0]);
      material.emissiveColor.copyFrom(model[1]);
      if (shift) {
        const tint = Color3.FromArray(shift);
        material.albedoColor.multiplyInPlace(tint);
        material.emissiveColor.multiplyInPlace(tint);
      } else if (colour) material.albedoColor.copyFromFloats(...colour);
    };
    const applyTheme = (theme: ShipThemeId, initial = false) => {
      // What was taken over has its colours.
      const painted = initial ? banks.filter((b) => !borrowed.has(b)) : banks;
      if (!initial) for (const b of banks) b.structure?.setTheme(theme);
      for (const b of painted)
        b.pattern(
          b.loaded.meshes.filter((m) => !m.metadata.surface),
          SHIP_THEMES[theme].pattern,
        );
      const { emit_a, emit_b, primary, secondary } = SHIP_THEMES[theme].slots;
      const gunmetal = primary.colour.map(
        (v, i) => v * 0.25 + secondary.colour[i] * 0.75,
      );
      for (const b of painted) b.prints?.paint(theme);
      if (cargoFloor?.material instanceof PBRMaterial)
        tintCabinBounce(cargoFloor.material, emit_b.colour, emit_a.colour);
      for (const b of painted)
        for (const mesh of b.loaded.meshes) {
          const material = mesh.material;
          if (!(material instanceof PBRMaterial)) continue;
          if (
            finish &&
            material.name === "glass_canopy" &&
            !material.emissiveTexture
          ) {
            material.emissiveColor.set(0.01, 0.06, 0.18);
            material.albedoColor.set(0.018, 0.088, 0.23);
          }
          if (b === deck)
            tintCabinBounce(material, emit_b.colour, emit_a.colour);
          if (material.metadata?.[MOLDED_FINISH_KEY]?.startsWith("plastic"))
            material.metallicF0Factor = SHIP_THEMES[theme].gloss ?? 1;
          let dyed = false;
          if (review) {
            const dye = berthDye(
              material.name,
              SHIP_THEMES[theme].slots.emit_a.colour,
            );
            if (dye) {
              dyed = true;
              const mapping =
                review.paintMapping?.get(material.name) ??
                review.paintMapping?.get("fabric_blue");
              const colour =
                mapping === "original"
                  ? kit.palette[material.name].colour
                  : mapping
                    ? (review.colours[theme]?.[mapping] ??
                      SHIP_THEMES[theme].slots[mapping].colour)
                    : dye;
              material.albedoColor = Color3.FromArray(colour);
              material.roughness = 0.88;
              material.metallic = 0;
            }
          }
          // Riftjack trim on large shell panels is burnished gunmetal.
          // Keep bright hazard yellow concentrated on machinery and mounts.
          const raiderPanel =
            theme === "riftjack" &&
            mesh.metadata.authoredStudy.placementRanges.every(
              (r: { piece: string }) => r.piece.startsWith("dorsal."),
            );
          if (
            tintShipPaint(mesh, (name, piece) => {
              const own =
                piece &&
                (dressedParts
                  ? componentPaint(theme, piece, name)
                  : solarCellColour(piece, name));
              if (own) return own;
              if (raiderPanel && name === "trim") return gunmetal;
              const slot = authoredThemeSlot(name, kit.palette);
              return slot
                ? SHIP_THEMES[theme].slots[slot].colour
                : hullPaint(SHIP_THEMES[theme], name);
            })
          )
            continue;
          const piece = mesh.metadata.authoredStudy.placementRanges[0]?.piece;
          // Unbatched cells keep the original GLB pigment as well.
          if (piece && solarCellColour(piece, material.name)) continue;
          if (piece && repaintPlasmaLamp(piece, material, theme)) continue;
          if (!review && piece && shieldEmitterSurface(piece, material.name)) {
            if (material.name.startsWith("blue")) {
              material.albedoColor.copyFromFloats(
                ...componentPaint(theme, piece, material.name)!,
              );
            } else {
              // Keep the tint in the unlit lens, too. The system owns intensity after binding.
              const colour = shieldEmitterLight(theme);
              material.albedoColor.copyFromFloats(...colour).scaleInPlace(0.16);
              material.emissiveColor.copyFromFloats(...colour);
              if (initial && finish && !material.name.includes("@low"))
                material.emissiveIntensity = 1.8;
            }
            continue;
          }
          const slot = authoredThemeSlot(material.name, kit.palette);
          if (!slot && !dyed) repaintModel(material, theme);
          if (slot && slot !== "emit_a" && slot !== "emit_b") {
            const paint =
              review?.paintMapping?.get(material.name.split("~")[0]) ?? slot;
            if (paint === "original") continue;
            material.albedoColor = Color3.FromArray(
              review?.colours[theme]?.[paint] ??
                SHIP_THEMES[theme].slots[slot as ShipKitSlot].colour,
            );
          }
          if (slot === "emit_a" || slot === "emit_b") {
            // Once bound, shipSystems owns intensity through damage and outages.
            if (initial && finish && !/@(low|gun)/.test(material.name))
              material.emissiveIntensity = slot === "emit_a" ? 4.5 : 5.5;
            material.emissiveColor = Color3.FromArray(
              SHIP_THEMES[theme].slots[slot].colour,
            );
          }
        }
    };
    applyTheme(options.theme, true);
    if (surfaces) {
      // Now each lamp has its place, its light and its colour.
      const { joinLamps } = await import("../surface/lamp-batch");
      for (const bank of banks)
        if (bank.tag === "deck" && !borrowed.has(bank))
          bank.lamps = joinLamps(
            surfaces,
            bank.loaded.meshes,
            options.playback,
          );
    }
    return {
      plan,
      layered,
      /** Marks of a hull built from layers; it has its own places for them. */
      decals: layered
        ? banks.flatMap(({ tag, structure }) =>
            (structure?.decals ?? []).filter(
              ({ view }) => tag === "flight" || view === "deck",
            ),
          )
        : undefined,
      footings,
      /** Along the walls of a deck built from layers. */
      floorShade: deck?.structure?.shade,
      cargoFloor,
      mapExhaust: mountExhaust(doc, options.catalog, propulsion),
      replacedMounts: propulsion.replacedMounts,
      replacedReactorObjects,
      nativeComponentCount:
        propulsion.replacedMounts.size +
        (options.exteriorOnly || options.standinComponents || review?.services
          ? 0
          : authoredTemplateComponents(dressed, propMap).filter(
              (row) =>
                !propulsion.replacedMounts.has(
                  row.object.slice("mount:".length),
                ),
            ).length),
      revision:
        review && local.size ? "local-review" : AUTHORED_TEMPLATE_KIT_REVISION,
      banks,
      surfaces,
      modelColours,
      /** Now it stands in the place of `previous`: what it took from there is its own. */
      takeOver() {
        for (const bank of borrowed)
          previous!.banks.splice(previous!.banks.indexOf(bank), 1);
        borrowed.clear();
      },
      dispose,
      setTheme: applyTheme,
      setView(view: "deck" | "flight") {
        for (const b of banks) {
          const enabled = b.tag === view;
          b.parent.setEnabled(enabled);
          b.lights.setEnabled(enabled);
        }
      },
      /** Without the lights: they would ask for other shaders. */
      showHull(view: "deck" | "flight") {
        for (const b of banks) b.parent.setEnabled(b.tag === view);
      },
      emissiveMeshes() {
        return banks.flatMap((b) => [
          ...(b.structure?.lamps ?? []),
          ...b.loaded.meshes.filter(
            (m) =>
              m.material instanceof PBRMaterial &&
              (m.material.emissiveColor.r +
                m.material.emissiveColor.g +
                m.material.emissiveColor.b >
                0 ||
                m.material.emissiveTexture),
          ),
        ]);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
