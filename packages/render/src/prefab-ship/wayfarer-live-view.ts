import { dressShip } from "@sidereal/sim/ship-dresser";
import { WAYFARER_GAMEPLAY_OBJECTS } from "@sidereal/content/wayfarer-authored-gameplay";
import { fleetComponents, fleetFixtures } from "./fleet-components";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";
import { mountExhaust, orbitalExhaust } from "./orbital-exhaust";
import { fittedObjectMatrix } from "./authored-template-objects";
import { coatingUV, orbitalSurface } from "./orbital-surface";
import { mergeFurniture } from "../render-quality";
import { machineryMotion, playback } from "../orbital-motion";
import {
  isWayfarerHullAccessProfile,
  HULL_ACCESS_PHYSICAL,
} from "@sidereal/content/hull-access-profile";
import {
  createAuthoredAssetLighting,
  readAuthoredAssetLighting,
} from "../authored-asset-lighting";
import { authoredInstanceMatrix } from "./wayfarer-authored-study";
import { publishedShipAccessBytes } from "./wayfarer-access-assets";
import {
  isWayfarerAccessProfile,
  WAYFARER_ACCESS_PHYSICAL,
  wayfarerAccessFurnitureMatrix,
} from "@sidereal/content/wayfarer-access-profile";
import type { Scene } from "@babylonjs/core/scene";
import { openSurfaces } from "../surface/open-surfaces";
import type { ShipSurfaces } from "../surface/ship-surfaces";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Light } from "@babylonjs/core/Lights/light";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { allOrDispose, verifyImmutableAssetSha256 } from "../asset-digest";
import {
  readWayfarerAuthoredStudy,
  WAYFARER_AUTHORED_STUDY_PINS,
  type AuthoredStudyInstance,
} from "@sidereal/content/wayfarer-authored-study";
import {
  readWayfarerAuthoredFlight,
  WAYFARER_AUTHORED_FLIGHT_PINS,
} from "@sidereal/content/wayfarer-authored-flight";
import {
  applyWayfarerAuthoredPlacementEdits,
  assertWayfarerPrefabContract,
} from "@sidereal/content/wayfarer-authored-gameplay";
import { type ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { moldedLightRig } from "../molded-plastic";
import { registerLocalPbrLight } from "../pbr-light-budget";
import { prefabFrameMatrix, prefabToShipLocal } from "./frames";
import { authoredWallJoints } from "./authored-wall-joints";
import { loadAuthoredStudy } from "./wayfarer-authored-study";
import { mergeStillCasters } from "../still-casters";
import {
  applyFurnishingMatrix,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  WAYFARER_POST_APERTURES,
  wayfarerNearWallPlacements,
} from "./wayfarer-authored-details";
import type { PrefabShipView, PrefabShipViewOptions } from "./ship-view";

const BASE = "/assets/ship-study/wayfarer-authored-r001/";
const FLIGHT_BASE = "/assets/ship-study/wayfarer-dorsal-r001/";
const OBJECT_LIGHTING_URL =
  "/assets/ship-study/wayfarer-object-lighting-r002/descriptor.json";
const OBJECT_LIGHTING_PIN =
  "58e7ab323edbadc488dcbc707e40a431249011bebf59ecfe205df1359540a017";
const DETAILS_BASE = "/assets/ship-study/wayfarer-details-r001/";
const OMITTED = new Set(["Hall_crew_chibi", "Hall_selection_ring"]);
const EXTERIOR = new Set([
  "canopy",
  "engine-pod",
  "hull-bay",
  "hull-corner",
  "livery",
  "nose",
  "structure",
]);
// Presentation-only pools, in the pinned layout's prefab metres. Keep the
// sphere on its side of the partition even when a floor batch spans rooms.
// Preserve height/range and hence the linear falloff directly below each pool.
const poolBounds: ReadonlyMap<string, readonly [number, number, number]> =
  new Map([
    ["LT_pool_8", [-4.625, 0.3, 1.18]],
    ["LT_pool_9", [-4.625, 2.75, 1.24]],
    ["LT_pool_14", [-1.55, -5.15, 0.78]],
    ["LT_pool_15", [-5.45, -5.15, 1.14]],
    ["LT_pool_22", [-3.6, -5, 0.94]],
    ["LT_pool_31", [-5, 2.75, 1.08]],
    ["LT_pool_34", [-1, -3, 1.34]],
  ]);

export function wayfarerPool(name: string, location: [number, number, number]) {
  const bounds = poolBounds.get(name);
  if (!bounds) return { location, range: 1.8 };
  const [x, y, range] = bounds;
  return { location: [x, y, (location[2] * range) / 1.8] as const, range };
}

const LOUNGE = new Set([
  ...[-3, -2, -1, 0].flatMap((x) =>
    [-5, -4, -3, -2].map((y) => `FLOOR_lounge_${x}_${y}`),
  ),
  "Lounge_coffee_table",
  "Lounge_plant_tall",
  "Lounge_poster_goodcrew",
  "Lounge_shelf_unit",
  "Lounge_sofa_l",
  "Lounge_walls_hall_post",
  "Lounge_walls_lounge_alcove",
  "PART_lounge_front",
  "POST_lounge_front",
  "POST_lounge_opening",
  ...["05", "06", "07", "08"].flatMap((n) => [
    `WALL_far_${n}`,
    `LINER_far_${n}`,
  ]),
]);

/** Remote prototypes contain only published external geometry, never furniture or room lights. */
export function wayfarerVisiblePlacements(
  instances: readonly AuthoredStudyInstance[],
  exteriorOnly: boolean,
  furnishings: FurnishingOverrides = {},
  accessProfile = false,
): AuthoredStudyInstance[] {
  return instances
    .filter(
      (row) =>
        !OMITTED.has(row.object) && (!exteriorOnly || EXTERIOR.has(row.role)),
    )
    .flatMap((row) => {
      const matrix = applyFurnishingMatrix(
        row.object,
        applyWayfarerAuthoredPlacementEdits(row.object, row.matrix),
        furnishings,
      );
      return matrix
        ? [
            {
              ...row,
              matrix: accessProfile
                ? wayfarerAccessFurnitureMatrix(row.object, matrix)
                : matrix,
            },
          ]
        : [];
    });
}

const pinnedBytesCache = new Map<string, Promise<Uint8Array>>();

async function bytes(url: string, pin?: string) {
  if (pin) {
    const key = `${url}\0${pin}`;
    let pending = pinnedBytesCache.get(key);
    if (!pending) {
      pending = (async () => {
        const response = await fetch(url);
        if (!response.ok) throw Error(`Wayfarer asset unavailable: ${url}`);
        const data = new Uint8Array(await response.arrayBuffer());
        const { ok } = await verifyImmutableAssetSha256(data, pin);
        if (!ok) throw Error(`Changed pinned Wayfarer asset: ${url}`);
        return data;
      })().catch((error) => {
        pinnedBytesCache.delete(key);
        throw error;
      });
      pinnedBytesCache.set(key, pending);
    }
    return pending;
  }
  const response = await fetch(url);
  if (!response.ok) throw Error(`Wayfarer asset unavailable: ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The trusted authored prefab's normal game view; no private harness scene or camera is used. */
export async function createWayfarerLiveView(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  options: PrefabShipViewOptions & { furnishings?: FurnishingOverrides },
): Promise<PrefabShipView> {
  assertWayfarerPrefabContract(doc);
  const hullAccess = isWayfarerHullAccessProfile(doc);
  const accessProfile = isWayfarerAccessProfile(doc) || hullAccess;
  const accessPhysical = hullAccess
    ? HULL_ACCESS_PHYSICAL
    : WAYFARER_ACCESS_PHYSICAL;
  const accessResolver = options.accessResolver ?? publishedShipAccessBytes;
  const root = new TransformNode(`prefab-ship:${doc.id}`, scene);
  root.parent = options.parent ?? null;
  root.position.y = 0.1875;
  // Remote hull proxies share the same author-to-game projection as detailed geometry.
  const frame = new TransformNode(`prefab-ship:${doc.id}:prefab-frame`, scene);
  frame.parent = root;
  frame.rotationQuaternion = new Quaternion();
  Matrix.FromArray(prefabFrameMatrix([0, 0])).decompose(
    frame.scaling,
    frame.rotationQuaternion,
    frame.position,
  );
  const lights: PointLight[] = [];
  let candidate: Awaited<ReturnType<typeof loadAuthoredStudy>> | undefined;
  let flightCandidate:
    Awaited<ReturnType<typeof loadAuthoredStudy>> | undefined;
  const assetRigs: ReturnType<typeof createAuthoredAssetLighting>[] = [];
  let stillCasters: ReturnType<typeof mergeStillCasters> | undefined;
  let surfaces: ShipSurfaces | undefined;
  /** All lamps of the rooms that stand still, in one mesh (#2969). */
  let lamps: ReturnType<ShipSurfaces["joinLamps"]>;
  const allMeshes = () => [
    ...(candidate?.meshes ?? []),
    ...(flightCandidate?.meshes ?? []),
  ];
  try {
    const [
      lightingBytes,
      manifestBytes,
      layoutBytes,
      descriptorBytes,
      flightBytes,
    ] = await Promise.all([
      bytes(OBJECT_LIGHTING_URL, OBJECT_LIGHTING_PIN),
      bytes(
        `${BASE}manifest.json`,
        WAYFARER_AUTHORED_STUDY_PINS.manifestSha256,
      ),
      bytes(`${BASE}layout.json`, WAYFARER_AUTHORED_STUDY_PINS.layoutSha256),
      bytes(`${BASE}descriptor.json`),
      bytes(
        `${FLIGHT_BASE}descriptor.json`,
        WAYFARER_AUTHORED_FLIGHT_PINS.descriptorSha256,
      ),
    ]);
    const parse = (data: Uint8Array): unknown =>
      JSON.parse(new TextDecoder().decode(data));
    const assetLighting = readAuthoredAssetLighting(parse(lightingBytes));
    const layout = parse(layoutBytes);
    const study = readWayfarerAuthoredStudy(
      parse(manifestBytes),
      layout,
      parse(descriptorBytes),
    );
    const flight = readWayfarerAuthoredFlight(parse(flightBytes));
    let instances = wayfarerVisiblePlacements(
      study.instances,
      options.exteriorOnly === true,
      options.furnishings,
      accessProfile,
    );
    if (!options.exteriorOnly)
      instances.push(...wayfarerNearWallPlacements(study.pieces));
    // Only the drives and two installed deck fixtures have visible legacy
    // meshes. The remaining systems live in the buried service space and are
    // inspected in Systems Design. Never draw those through the cabin floor.
    const deckFixtures = new Map([
      ["helm", "Cockpit_pilot_chair"],
      ["life", "Utility_utility_twin"],
    ]);
    const dressed = dressShip(doc, { catalog: options.catalog });
    const visible = {
      ...dressed,
      objects: [],
      components: dressed.components.filter(
        ({ mount, placement }) =>
          (placement.mount.attach === "face" && placement.anchorZ >= 0) ||
          (!options.exteriorOnly && deckFixtures.has(mount)),
      ),
    };
    const rooms = new Map<string, string | null>();
    const [equipment, replacements, openedSurfaces] = await allOrDispose([
      {
        promise: options.localTemplate
          ? Promise.resolve(options.localTemplate)
          : fleetComponents(visible),
      },
      {
        promise: options.localTemplate?.pieces
          ? Promise.resolve(options.localTemplate.pieces)
          : fleetFixtures(instances),
      },
      {
        promise: !options.exteriorOnly
          ? openSurfaces(scene, { of: (object) => rooms.get(object) })
          : Promise.resolve(undefined),
        dispose: (value) => value?.dispose(),
      },
    ]);
    surfaces = openedSurfaces;
    if (!equipment) throw Error("Missing Wayfarer equipment");
    const mounted = authoredTemplatePropulsion(
      visible,
      new Map(),
      options.catalog,
      equipment.pieces,
    );
    const pods: AuthoredStudyInstance[] = [];
    for (const row of mounted.instances) {
      const fixture = deckFixtures.get(row.object.slice("mount:".length));
      if (fixture) {
        const body = WAYFARER_GAMEPLAY_OBJECTS.find(
          (o) => o.object === fixture,
        )!;
        const piece = mounted.pieces.find((p) => p.id === row.piece)!;
        // Preserve removals and transforms of the original collision fixture.
        const fit = fittedObjectMatrix(
          piece,
          [(body.max[0] + body.min[0]) / 2, (body.max[1] + body.min[1]) / 2],
          [body.max[0] - body.min[0], body.max[1] - body.min[1]],
          body.max[2] - body.min[2],
          fixture === "Utility_utility_twin" ? 1 : 0,
          body.min[2] - root.position.y,
        );
        const moved = applyFurnishingMatrix(fixture, fit, options.furnishings);
        if (!moved) continue;
        const matrix = accessProfile
          ? wayfarerAccessFurnitureMatrix(fixture, moved)
          : moved;
        instances = instances.map((old) =>
          old.object !== fixture
            ? old
            : { ...old, piece: row.piece, frame: "piece-local", matrix },
        );
      } else {
        // Local study origin is above the ship origin. Exhaust stays ship-local.
        const matrix = row.matrix.map((r) => [...r]);
        matrix[2][3] -= root.position.y;
        pods.push({
          ...row,
          role: "engine-pod",
          room: null,
          matrix,
          originalMatrix: [],
          frame: "piece-local",
          trueScale: true,
          mirrored: false,
        });
      }
    }
    const retain = (r: { piece: string }) => !r.piece.startsWith("engine.pod.");
    instances = [...instances.filter(retain), ...pods];
    const coated = (id: string) =>
      equipment.pieces.has(id) || replacements.has(id);
    const finish = orbitalSurface(scene, equipment.maps);
    const surface: NonNullable<
      Parameters<typeof loadAuthoredStudy>[6]
    >["transformGeometry"] = (row, geometry, transform, name) => ({
      geometry:
        geometry.uvs && coated(row.piece)
          ? {
              ...geometry,
              uvs: coatingUV(
                row.piece,
                name,
                geometry.uvs,
                geometry.positions,
                row.matrix,
                geometry.normals,
              ),
            }
          : geometry,
      transform,
    });
    const identity = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    const accessInstance = (id: string): AuthoredStudyInstance => ({
      object: id,
      piece: id,
      role: "structure",
      room: null,
      matrix: identity,
      originalMatrix: identity,
      frame: "piece-local",
      trueScale: true,
      mirrored: false,
    });
    if (accessProfile) {
      const omitted = new Set(accessPhysical.omitted.deck);
      instances = instances.filter((row) => !omitted.has(row.object));
      if (!options.exteriorOnly) instances.push(accessInstance("native.deck"));
    }
    const accessPiece = (id: string) => {
      const piece = accessPhysical.pieces.find((p) => p.id === id);
      if (!piece || piece.frame !== "piece-local")
        throw Error("Invalid proposed native access piece");
      return Object.freeze({ ...piece, frame: "piece-local" as const });
    };
    const resolveAccess = (id: string) => accessResolver(accessPiece(id));
    // A room prop is exported into the exact local bounds of its source. Reuse
    // every object id and accepted placement, including moves and deletions.

    const joints = authoredWallJoints(instances);
    const deckPieces = study.pieces.map((piece) => {
      const original = WAYFARER_POST_APERTURES[piece.id] ?? piece;
      const local =
        piece.id.startsWith("prop.props_") && replacements.get(piece.id);
      return local
        ? { ...original, sha256: local.sha256, triangles: local.triangles }
        : original;
    });
    const mergePaint = mergeFurniture(
      new URLSearchParams(globalThis.location?.search),
    );
    const used = new Set(instances.map((row) => row.piece));
    const regions = new Map(
      instances.map((row) => [
        row.object,
        `${options.exteriorOnly ? "exterior" : "own"}/${LOUNGE.has(row.object) || row.object === "HULL_far_bay04_cluster" ? "lounge" : "rest"}`,
      ]),
    );
    if (!options.exteriorOnly) {
      for (const row of instances) rooms.set(row.object, row.room);
      candidate = await loadAuthoredStudy(
        scene,
        [
          ...deckPieces.filter((piece) => used.has(piece.id)),
          ...mounted.pieces.filter((p) => used.has(p.id)),
          ...(accessProfile ? [accessPiece("native.deck")] : []),
        ],
        instances,
        accessProfile ? accessPhysical.palette : study.palette,
        [0, 0],
        (piece) =>
          piece.id === "native.deck"
            ? resolveAccess(piece.id)
            : equipment.pieces.has(piece.id) &&
                /^(drive|module)\./.test(piece.id)
              ? Promise.resolve(equipment.pieces.get(piece.id)!.bytes)
              : piece.id.startsWith("prop.props_") && replacements.has(piece.id)
                ? Promise.resolve(replacements.get(piece.id)!.bytes)
                : bytes(
                    `${WAYFARER_POST_APERTURES[piece.id] ? DETAILS_BASE : BASE}${piece.file}`,
                  ),
        {
          parent: root,
          batchRegions: regions,
          regionPaints: true,
          mergeFurniture: mergePaint,
          deckCoating: mergePaint ? coated : undefined,
          surfaces,
          assetLighting,
          reuseSources: true,
          transformGeometry: (row, geometry, transform, name) =>
            surface(
              row,
              joints.fit(row, geometry, name, transform.m),
              transform,
              name,
            ),
        },
      );
    }
    const flightInstances = [
      ...flight.instances.filter(
        (row) =>
          retain(row) &&
          (!accessProfile ||
            !accessPhysical.omitted.flight.includes(row.object)),
      ),
      ...pods,
      ...(accessProfile ? [accessInstance("native.flight")] : []),
    ];
    const flightUsed = new Set(flightInstances.map((row) => row.piece));
    flightCandidate = await loadAuthoredStudy(
      scene,
      [
        ...flight.pieces.filter((piece) => flightUsed.has(piece.id)),
        ...mounted.pieces.filter((p) => flightUsed.has(p.id)),
        ...(accessProfile ? [accessPiece("native.flight")] : []),
      ],
      flightInstances,
      accessProfile ? accessPhysical.palette : flight.palette,
      [0, 0],
      (piece) =>
        piece.id === "native.flight"
          ? resolveAccess(piece.id)
          : equipment.pieces.has(piece.id) && piece.id.startsWith("drive.")
            ? Promise.resolve(equipment.pieces.get(piece.id)!.bytes)
            : bytes(`${FLIGHT_BASE}${piece.file}`),
      {
        parent: root,
        assetLighting,
        reuseSources: true,
        pause: options.exteriorOnly
          ? () => new Promise<void>((done) => setTimeout(done))
          : undefined,
        transformGeometry: surface,
        batchRegions: new Map(
          flightInstances.map((row) => [row.object, "exterior/flight"]),
        ),
      },
    );
    if (scene.isDisposed || root.isDisposed())
      throw Error("Wayfarer view load cancelled");
    // Separate bank parents let ship-glow-occluders keep one cached hull mask
    // per view, matching authored-template-view.ts without rebuilding on toggle.
    const deckBank = candidate
      ? new TransformNode(`authored-template:${doc.id}:deck`, scene)
      : undefined;
    if (deckBank) deckBank.parent = root;
    const flightBank = new TransformNode(
      `authored-template:${doc.id}:flight`,
      scene,
    );
    flightBank.parent = root;
    for (const mesh of candidate?.meshes ?? []) {
      mesh.parent = deckBank!;
      if (
        mesh.material instanceof PBRMaterial &&
        (mesh.metadata.authoredStudy.deckCoating ??
          mesh.metadata.authoredStudy.placementRanges.every(
            (r: { piece: string }) => coated(r.piece),
          ))
      )
        finish(mesh, mesh.material, "deck");
    }
    for (const mesh of flightCandidate.meshes) {
      mesh.parent = flightBank;
      if (
        mesh.material instanceof PBRMaterial &&
        mesh.metadata.authoredStudy.placementRanges.every(
          (r: { piece: string }) => coated(r.piece),
        )
      )
        finish(mesh, mesh.material, "flight");
    }
    moldedLightRig(scene).include(allMeshes());
    const attachLighting = (
      rows: typeof instances,
      meshes: NonNullable<typeof flightCandidate>["meshes"],
      pieces: readonly { id: string; sha256: string }[],
      cohort: string,
    ) =>
      createAuthoredAssetLighting(
        scene,
        root,
        rows.flatMap((row) => {
          const piece = pieces.find((piece) => piece.id === row.piece);
          const asset = piece && assetLighting.get(piece.sha256);
          if (!asset?.sockets.length) return [];
          const region =
            cohort === "deck" ? regions.get(row.object) : "exterior/flight";
          return [
            {
              id: `${cohort}:${row.object}`,
              matrix: authoredInstanceMatrix(row.frame, row.matrix, [0, 0]),
              asset,
              receivers: meshes.filter(
                (mesh) => mesh.metadata.authoredStudy.receiverRegion === region,
              ),
            },
          ];
        }),
      );
    const deckRig = candidate
      ? attachLighting(instances, candidate.meshes, deckPieces, "deck")
      : undefined;
    const flightRig = attachLighting(
      flightInstances,
      flightCandidate.meshes,
      flight.pieces,
      "flight",
    );
    if (deckRig) assetRigs.push(deckRig);
    assetRigs.push(flightRig);

    if (!options.exteriorOnly) {
      // The world creates its star and fill before loading the ship. Prepare
      // both banks now so pipeline warm-up sees the first draw's light list
      // even while the loading screen holds back scene.render().
      const fill = scene.getLightByName("construction-fill");
      if (fill) fill.excludedMeshes.push(...allMeshes());
      const shadow = scene
        .getLightByName("construction-star")
        ?.getShadowGenerator();
      if (shadow instanceof ShadowGenerator) {
        shadow.bias = 0.0005;
        shadow.normalBias = 0.01;
        for (const mesh of allMeshes()) shadow.addShadowCaster(mesh);
        // Inside and outside: a ship that flies has its shadows drawn again in every picture.
        stillCasters = mergeStillCasters(shadow, [
          ...(deckBank
            ? [{ frame: deckBank, sources: candidate!.meshes }]
            : []),
          { frame: flightBank, sources: flightCandidate!.meshes },
        ]);
      }
      const fixtureLimit = Math.max(
        0,
        Math.min(8, Math.floor(options.roomLights ?? 8)),
      );
      const selected = new Set(
        [
          "LT_pool_8",
          "LT_pool_9",
          "LT_pool_15",
          "LT_pool_31",
          "LT_pool_34",
          "LT_pool_14",
          "LT_pool_21",
          "LT_pool_22",
        ].slice(0, fixtureLimit),
      );
      const loungeLights = new Set([
        "LT_pool_14",
        "LT_pool_21",
        "LT_pool_22",
        "LT_pool_34",
      ]);
      const rows = (
        layout as {
          lights: {
            name: string;
            location: [number, number, number];
            colour: [number, number, number];
            watts: number;
            radius: number;
          }[];
        }
      ).lights;
      for (const row of rows.filter((row) => selected.has(row.name))) {
        const pool = wayfarerPool(row.name, row.location);
        const light = new PointLight(
          `wayfarer:${root.uniqueId}:${row.name}`,
          Vector3.FromArray(prefabToShipLocal(pool.location, [0, 0])),
          scene,
        );
        light.parent = root;
        light.diffuse = Color3.FromArray(row.colour);
        light.specular = Color3.Black();
        light.intensity = row.watts / 10;
        light.intensityMode = Light.INTENSITYMODE_LUMINOUSINTENSITY;
        light.falloffType = Light.FALLOFF_STANDARD;
        light.radius = row.radius;
        light.range = pool.range;
        light.shadowEnabled = false;
        light.includedOnlyMeshes = candidate!.meshes.filter((mesh) => {
          const region = mesh.metadata.authoredStudy.receiverRegion;
          return region.endsWith("/lounge")
            ? loungeLights.has(row.name)
            : !loungeLights.has(row.name) || row.name === "LT_pool_34";
        });
        registerLocalPbrLight(light, `wayfarer:${root.uniqueId}:${row.name}`);
        lights.push(light);
      }
    }
    let view: "deck" | "flight" | undefined;
    const setView = (next: "deck" | "flight") => {
      const resolved = options.exteriorOnly ? "flight" : next;
      if (view === resolved) return;
      view = resolved;
      // Separate exact cohorts avoid overlaying the later grid roof on the older bow.
      // Toggling the bank parent keeps both banks' glow masks cached across views.
      deckBank?.setEnabled(view === "deck");
      flightBank.setEnabled(view === "flight");
      for (const light of lights) light.setEnabled(view === "deck");
      deckRig?.setEnabled(view === "deck");
      flightRig.setEnabled(view === "flight");
    };
    const controls =
      options.localTemplate?.playback ?? options.playback ?? playback();
    // Both cohorts share the same drive sockets. In live play the server
    // controls exhaust through mapExhaust instead of the Atlas slider.
    const preview = options.localTemplate;
    if (
      preview &&
      !preview.gameplay &&
      !preview.services &&
      options.staticPlumes !== false
    ) {
      const plume = orbitalExhaust(
        root,
        doc,
        options.catalog,
        mounted,
        "flight",
        controls,
      );
      if (plume) plume.position.y = -root.position.y;
    }
    const deckMotion = candidate && machineryMotion(candidate.meshes, controls);
    const flightMotion = machineryMotion(flightCandidate.meshes, controls);
    const observer = scene.onBeforeRenderObservable.add(() => {
      if (root.isEnabled())
        (view === "deck" ? deckMotion : flightMotion)?.(
          scene.getEngine().getDeltaTime() / 1000,
        );
    });
    root.onDisposeObservable.addOnce(() =>
      scene.onBeforeRenderObservable.remove(observer),
    );
    if (candidate) lamps = surfaces?.joinLamps(candidate.meshes, controls);
    setView(options.view);
    return {
      root,
      // Its lettering is part of the model.
      setName: () => {},
      mapExhaust: mountExhaust(doc, options.catalog, mounted),
      // Authored geometry is already dressed. No procedural dressing is admitted to this view.
      dressed: {
        id: doc.id,
        theme: doc.theme,
        markings: doc.markings,
        kit: [],
        generated: [],
        decals: [],
        components: [],
        objects: [],
        lights: [],
        labels: [],
        contacts: [],
        bounds: [-11, -6.5, 13, 6.5],
        stats: {
          cassettes: 0,
          roof: 0,
          skins: 0,
          floors: 0,
          walls: 0,
          partitions: 0,
          doors: 0,
          posts: 0,
          sockets: 0,
        },
      },
      setView,
      async update(next) {
        if (JSON.stringify(next) !== JSON.stringify(doc))
          throw Error(
            "Authored Wayfarer requires a new pinned prefab revision for edits",
          );
      },
      setTheme(next) {
        if (next !== doc.theme)
          throw Error("Authored Wayfarer materials are pinned to its faction");
      },
      emissiveMeshes: () =>
        allMeshes().filter(
          (mesh) =>
            mesh.isEnabled() &&
            mesh.material instanceof PBRMaterial &&
            mesh.material.emissiveColor
              .asArray()
              .some((channel) => channel > 0),
        ),
      metrics() {
        const active = view === "deck" ? candidate! : flightCandidate!;
        const activeInstances = view === "deck" ? instances : flightInstances;
        const meshes = active.meshes.filter((mesh) => mesh.isEnabled());
        const triangles = meshes.reduce(
          (n, mesh) => n + mesh.getTotalIndices() / 3,
          0,
        );
        return {
          visualRevision:
            options.localTemplate && view === "deck"
              ? "local-review"
              : accessProfile
                ? `${accessPhysical.revision}-${view}-proposal`
                : view === "deck"
                  ? "wayfarer-authored-r001-live"
                  : "wayfarer-dorsal-r001-live",
          drawCalls: scene.getEngine()._drawCalls?.current ?? 0,
          instances: activeInstances.length,
          triangles,
          pieces: active.report.pieces,
          meshes: meshes.length,
          kitTriangles: triangles,
          generatedTriangles: 0,
          glbTriangles: triangles,
          effectTriangles: 0,
          componentGlbs: activeInstances.filter(
            (row) => row.role === "engine-pod" && !row.piece.endsWith(".logos"),
          ).length,
          componentStandins: 0,
        };
      },
      dispose() {
        stillCasters?.dispose();
        const owned = new Set<AbstractMesh>(allMeshes());
        const fill = scene.getLightByName("construction-fill");
        if (fill)
          fill.excludedMeshes = fill.excludedMeshes.filter(
            (mesh) => !owned.has(mesh),
          );
        const shadow = scene
          .getLightByName("construction-star")
          ?.getShadowGenerator();
        if (shadow instanceof ShadowGenerator)
          for (const mesh of owned) shadow.removeShadowCaster(mesh);
        for (const rig of assetRigs) rig.dispose();
        for (const light of lights) light.dispose();
        candidate?.dispose();
        lamps?.dispose();
        surfaces?.dispose();
        flightCandidate!.dispose();
        root.dispose();
      },
    };
  } catch (error) {
    stillCasters?.dispose();
    for (const rig of assetRigs) rig.dispose();
    for (const light of lights) light.dispose();
    candidate?.dispose();
    lamps?.dispose();
    surfaces?.dispose();
    flightCandidate?.dispose();
    root.dispose();
    throw error;
  }
}
