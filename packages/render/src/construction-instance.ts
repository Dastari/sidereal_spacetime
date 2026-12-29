import { protectPbrLight } from "./pbr-light-budget";
import { createShadowCasterTransformCache } from "./shadow-transform-refresh";
import { createLayoutFloorSlabs } from "./layout-floor-slabs";
import { CONSTRUCTION_INSET_VISUAL_PIN } from "@sidereal/content/construction-inset-visuals";
import { createEquipmentLighting } from "./equipment-lighting";
import { setMeshRole } from "./mesh-roles";
import {
  bindNativeAirlockPlan,
  type NativeAirlockDocument,
} from "@sidereal/sim/construction-airlock-document";
import { compilePublishedNativeExternalAirlock } from "@sidereal/sim/construction-airlock-published";
import { NATIVE_EXTERNAL_AIRLOCK_SOURCES } from "@sidereal/content/construction-airlock-room";
import { loadNativeAirlockScene } from "./native-airlock-scene";
import { NATIVE_PRESSURE_ROOM_SOURCES } from "@sidereal/content/construction-pressure-room";
import {
  compilePublishedNativePressureRoom,
  NATIVE_PRESSURE_FLOW_POLICY,
} from "@sidereal/sim/construction-native-room-published";
import { loadConstructionPressureRoom } from "./construction-pressure-room";
import { planPinnedBoundaryFamily } from "@sidereal/sim/construction-boundary-family";
import {
  CONSTRUCTION_BOUNDARY_FAMILY_INTERFACES,
  CONSTRUCTION_BOUNDARY_FAMILY_GLB_SHA,
  CONSTRUCTION_BOUNDARY_FAMILY_URL,
} from "@sidereal/content/construction-boundary-family";
import { compileLayout } from "@sidereal/sim/layout-compiler";
import { onSegment } from "@sidereal/sim/layout-geometry";
import { transformPoint, type Point } from "@sidereal/content/ship-layout";
import { planNativeBoundaries } from "@sidereal/sim/construction-boundaries";
import { loadConstructionBoundaries } from "./construction-boundaries";
import { planNativeRoofs } from "@sidereal/sim/construction-roofs";
import { loadConstructionRoofs } from "./construction-roofs";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CrewSun } from "./crew/crew-bounds";
import { shareCrewBounds } from "./render-quality";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { ConstructionDocument } from "@sidereal/content/construction";
import type { PartAsset, PartPlacement } from "@sidereal/content/assembly";
import { PINNED_FLOOR_KIT } from "@sidereal/sim/construction-transactions";
import { compileShownShip } from "@sidereal/sim/visitor-document";
import { compileDeckCollision } from "@sidereal/sim/construction-collision";
import { isPrefabConstruction } from "@sidereal/sim/prefab-construction";
import {
  loadEquipmentPrototypes,
  equipmentPlacement,
} from "./installed-equipment";
import type { ManagedLocalLight } from "./local-light-budget";
export interface ConstructionRenderInput {
  instanceId: string;
  documentJson: string;
  furnishingsJson?: string;
  furnishingRevision?: bigint;
  deckId: string;
}
function prefabFastFrame(
  documentJson: string,
  instanceId: string,
  deckId: string,
) {
  let raw: unknown;
  try {
    raw = JSON.parse(documentJson);
  } catch {
    return undefined;
  }
  if (!isPrefabConstruction(raw)) return undefined;
  const document = raw as ConstructionDocument;
  if (document.airlockRoom || document.pressureRoom) return undefined;
  if (document.layout?.id !== instanceId) return undefined;
  const deck = document.layout.decks?.find((d) => d.id === deckId);
  if (!deck || typeof deck.elevation !== "number") return undefined;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const tile of document.layout.tiles ?? []) {
    if (tile.deckId !== deckId) continue;
    for (const p of tile.vertices ?? []) {
      const x = p[0] / 32,
        y = p[1] / 32;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return undefined;
  return {
    cameraFrame: {
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      halfExtent: Math.max(maxX - minX, maxY - minY) / 2,
      halfX: (maxX - minX) / 2,
      halfY: (maxY - minY) / 2,
    },
    walkingElevation:
      deck.elevation / 32 + PINNED_FLOOR_KIT.datums.floorTop / 32,
  };
}

/** Native authored floors use exact server placement IDs. */
export async function loadConstructionInstance(
  scene: Scene,
  parent: TransformNode,
  input: ConstructionRenderInput,
) {
  parent.metadata = { ...parent.metadata, instanceId: input.instanceId };
  // loadPrefabShipPresentation draws prefab ships whole; read the walking datum
  // and camera frame directly without re-deriving and hashing the full layout.
  const prefabFrame = prefabFastFrame(
    input.documentJson,
    input.instanceId,
    input.deckId,
  );
  if (prefabFrame)
    return {
      ...prefabFrame,
      placements: [],
      meshes: [],
      setDoors() {},
      setView() {},
      dispose() {},
    };
  const document = JSON.parse(
    compileShownShip(input.documentJson).canonical,
  ) as ConstructionDocument;
  if (
    document.layout.id !== input.instanceId ||
    !document.layout.decks.some((d) => d.id === input.deckId)
  )
    throw Error("Construction instance/deck mismatch");
  if (document.airlockRoom) {
    const native = bindNativeAirlockPlan(
      document as NativeAirlockDocument,
      compilePublishedNativeExternalAirlock,
      input.instanceId,
    );
    return loadNativeAirlockScene(scene, parent, {
      instanceId: input.instanceId,
      deckId: input.deckId,
      installation: native.installation,
      doors: native.doors.map((d) => ({
        openingId: d.id,
        originM: d.originM,
        quarterTurns: d.quarterTurns,
      })),
      elevationM: 0,
      sources: NATIVE_EXTERNAL_AIRLOCK_SOURCES,
    });
  }
  if (document.pressureRoom) {
    const openingId = document.layout.openings[0].id;
    const native = compilePublishedNativePressureRoom({
      instanceId: input.instanceId,
      deckId: input.deckId,
      openingId,
      apertureFraction: 0,
      sealRetraction: 0,
      flowPolicy: NATIVE_PRESSURE_FLOW_POLICY,
    });
    return loadConstructionPressureRoom(scene, parent, {
      instanceId: input.instanceId,
      deckId: input.deckId,
      openingId,
      installation: native.installation,
      elevationM: document.layout.decks[0].elevation / 32,
      sources: NATIVE_PRESSURE_ROOM_SOURCES,
    });
  }
  const deck = document.layout.decks.find((d) => d.id === input.deckId)!;
  const vertices = document.layout.tiles
    .filter((t) => t.deckId === input.deckId)
    .flatMap((t) => t.vertices);
  const minX = Math.min(...vertices.map((p) => p[0])) / 32,
    maxX = Math.max(...vertices.map((p) => p[0])) / 32;
  const minY = Math.min(...vertices.map((p) => p[1])) / 32,
    maxY = Math.max(...vertices.map((p) => p[1])) / 32;
  const frame = {
    cameraFrame: {
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      halfExtent: Math.max(maxX - minX, maxY - minY) / 2,
      halfX: (maxX - minX) / 2,
      halfY: (maxY - minY) / 2,
    },
    walkingElevation:
      deck.elevation / 32 + PINNED_FLOOR_KIT.datums.floorTop / 32,
  };
  // loadPrefabShipPresentation draws these ships whole. A floor of the old kit
  // would be downloaded and built first, and hidden for good straight after.
  if (isPrefabConstruction(document))
    return {
      ...frame,
      placements: [],
      meshes: [],
      setDoors() {},
      setView() {},
      dispose() {},
    };
  const response = await fetch("/assets/assembly/floor-manifest.json");
  if (!response.ok) throw Error("Native floor catalog unavailable");
  const catalog = (await response.json()) as {
    entries: { asset: PartAsset }[];
  };
  const shapedFloors =
    document.layout.structure?.schema === "sidereal.layout-structure.v2";
  const requested = shapedFloors
    ? []
    : document.floors.filter((p) => p.deckId === input.deckId);
  const assets = requested.map((p) => {
    const nominal = PINNED_FLOOR_KIT.parts.find((n) => n.id === p.partId)!;
    const asset = catalog.entries.find(
      (e) => e.asset.id === nominal.native.assetId,
    )?.asset;
    if (
      !asset?.visual ||
      asset.visual.sha256 !== nominal.native.sha256 ||
      asset.visual.nodePrefix !== nominal.native.nodePrefix ||
      `r${String(asset.visual.revision).padStart(3, "0")}` !==
        nominal.native.revision
    )
      throw Error("Pinned native floor visual mismatch");
    const offset = nominal.native.sourceToNominal;
    if (
      offset.translation.some((v) => v !== 0) ||
      offset.quarterTurns !== 0 ||
      offset.reflected
    )
      throw Error(
        "Native floor adapter requires explicit nonidentity transform support",
      );
    return asset;
  });
  const unique = [...new Map(assets.map((a) => [a.id, a])).values()],
    prototypes = await loadEquipmentPrototypes(scene, unique);
  if (scene.isDisposed || parent.isDisposed())
    throw Error("Construction load cancelled");
  const release: (() => void)[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of release.reverse()) cleanup();
  };
  try {
    const placements = requested.map((p, i) => {
      const asset = assets[i];
      const placement: PartPlacement = {
        id: p.id,
        assetId: asset.id,
        position: p.origin.map((v) => v / 32) as [number, number, number],
        rotation: (p.quarterTurns * Math.PI) / 2,
        flipped: p.reflected,
        removedCells: [],
      };
      const result = equipmentPlacement(
        scene,
        parent,
        asset,
        placement,
        prototypes.get(asset.id)!,
      );
      release.push(() => {
        result.lighting.dispose();
        result.node.dispose();
      });
      result.node.metadata = {
        ...result.node.metadata,
        instanceId: input.instanceId,
        deckId: input.deckId,
      };
      for (const m of result.meshes) {
        // Structural floors block the pick ray but are not selectable equipment.
        m.isPickable = true;
        m.metadata = {
          ...m.metadata,
          ...result.node.metadata,
          category: "floor",
        };
      }
      return result;
    });
    const slabs = shapedFloors ? createLayoutFloorSlabs(scene) : undefined;
    if (slabs) release.push(() => slabs.dispose());
    const slabIssues =
      slabs?.update(
        { document: document.layout, deckId: input.deckId },
        true,
      ) ?? [];
    if (slabIssues.length) {
      slabs?.dispose();
      throw Error(slabIssues.join("; "));
    }
    const slabPlacements = (slabs?.meshes ?? []).map((mesh) => {
      mesh.parent = parent;
      mesh.isPickable = true;
      mesh.metadata = {
        ...mesh.metadata,
        instanceId: input.instanceId,
        deckId: input.deckId,
        category: "floor",
      };
      const lighting = createEquipmentLighting(scene, mesh, []);
      lighting.setMeshes([mesh]);
      release.push(() => lighting.dispose());
      return { node: mesh, meshes: [mesh], lighting };
    });
    const compiled = compileLayout(document.layout);
    const perimeter = compiled.walls.filter(
      (w) => w.deckId === input.deckId && w.source === "perimeter",
    );
    const isInset =
      document.boundaryKit?.id === CONSTRUCTION_INSET_VISUAL_PIN.id;
    const insetKit = isInset ? await import("./inset-instance") : undefined;
    const insetPlan = insetKit
      ? insetKit.planLayoutInsetVisuals({
          document: document.layout,
          compiled,
          deckId: input.deckId,
        })
      : undefined;
    if (insetPlan?.issues.length)
      throw Error(insetPlan.issues.map((i) => i.message).join("; "));
    const inset =
      insetKit && insetPlan
        ? await insetKit.loadInsetNativeVisuals(
            scene,
            parent,
            insetPlan.requests.filter(
              (request) =>
                !shapedFloors ||
                insetKit.INSET_VISUAL_PARTS.find(
                  (part) => part.key === request.key,
                )?.kind !== "floor",
            ),
          )
        : undefined;
    if (inset) release.push(() => inset.dispose());
    if (scene.isDisposed || parent.isDisposed())
      throw Error("Construction load cancelled");
    const insetPlacements = (inset?.roots ?? []).map((node) => {
      node.metadata = {
        ...node.metadata,
        instanceId: input.instanceId,
        deckId: input.deckId,
        authoringPreview: false,
        category: node.metadata.role,
        constructionBoundary: node.metadata.role === "wall",
        damageReady: false,
      };
      const meshes = inset!.meshes.filter((m) => m.parent === node);
      for (const mesh of meshes) {
        mesh.metadata = { ...node.metadata };
        mesh.isPickable = true;
      }
      const lighting = createEquipmentLighting(scene, node, []);
      lighting.setMeshes(meshes);
      release.push(() => lighting.dispose());
      return { node, meshes, lighting };
    });
    for (const mesh of inset?.meshes ?? []) {
      if (!mesh.metadata?.nativeBatch) continue;
      mesh.metadata = {
        ...mesh.metadata,
        instanceId: input.instanceId,
        deckId: input.deckId,
        category: mesh.metadata.role,
        authoringPreview: false,
      };
      mesh.isPickable = true;
    }
    const insetCutaway =
      insetKit && inset
        ? insetKit.createInsetWallCutaway(scene, parent, inset)
        : undefined;
    const familyPlan =
      document.boundaryKit?.revision === "r004"
        ? planPinnedBoundaryFamily(document.layout, input.deckId)
        : null;
    const boundaries = familyPlan
      ? await loadConstructionBoundaries(
          scene,
          parent,
          familyPlan.placements.map((p) => {
            const point: Point =
              p.aUnits && p.bUnits
                ? [
                    (p.aUnits[0] + p.bUnits[0]) / 2,
                    (p.aUnits[1] + p.bUnits[1]) / 2,
                  ]
                : p.originUnits;
            const cutawayNormals = perimeter
              .filter((w) => onSegment(point, w.a, w.b))
              .map((w) => [w.b[1] - w.a[1], w.a[0] - w.b[0]] as Point);
            return {
              ...p,
              origin: [
                p.originUnits[0],
                p.originUnits[1],
                familyPlan.elevationUnits,
              ] as [number, number, number],
              cutawayNormals,
            };
          }),
          {
            sha256: CONSTRUCTION_BOUNDARY_FAMILY_GLB_SHA,
            url: CONSTRUCTION_BOUNDARY_FAMILY_URL,
            revision: "r004",
            parts: CONSTRUCTION_BOUNDARY_FAMILY_INTERFACES.parts,
          },
        )
      : document.boundaryKit && !isInset
        ? await loadConstructionBoundaries(
            scene,
            parent,
            planNativeBoundaries(document.layout, input.deckId, {
              floorTopUnits: 6,
            }).placements.map((p) => {
              const offset = transformPoint(
                  [
                    p.partId === "wall-2m"
                      ? 32
                      : p.partId === "wall-1m"
                        ? 16
                        : 0,
                    0,
                  ],
                  p.quarterTurns,
                ),
                point: Point = [
                  p.originUnits[0] + offset[0],
                  p.originUnits[1] + offset[1],
                ];
              const cutawayNormals = perimeter
                .filter((w) => onSegment(point, w.a, w.b))
                .map((w) => [w.b[1] - w.a[1], w.a[0] - w.b[0]] as Point);
              return { ...p, origin: p.originUnits, cutawayNormals };
            }),
          )
        : null;
    if (boundaries) release.push(() => boundaries.dispose());
    const roofPlacements = document.roofKit
      ? planNativeRoofs(document, input.deckId)
      : [];
    const roofs = roofPlacements.length
      ? await loadConstructionRoofs(scene, parent, roofPlacements)
      : null;
    if (roofs) release.push(() => roofs.dispose());
    if (scene.isDisposed || parent.isDisposed())
      throw Error("Construction load cancelled");
    // Clearly marked review guides until a native wall interface is installed.
    const collision = compileDeckCollision(document.layout, input.deckId, {
      shipId: input.instanceId,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
    });
    for (const wall of boundaries || inset
      ? []
      : [...collision.walls, ...collision.openings]) {
      const height = deck.elevation / 32 + 0.21;
      const line = CreateLines(
        "construction-boundary-guide-" + wall.id,
        {
          points: [
            new Vector3(wall.a[0], height, -wall.a[1]),
            new Vector3(wall.b[0], height, -wall.b[1]),
          ],
        },
        scene,
      );
      setMeshRole(line, "effect");
      line.parent = parent;
      release.push(() => line.dispose());
      line.color = Color3.FromHexString("#e3b85c");
      line.isPickable = false;
    }
    return {
      ...frame,
      placements: [
        ...placements,
        ...slabPlacements,
        ...insetPlacements,
        ...(boundaries?.placements ?? []),
        ...(roofs?.placements ?? []),
      ],
      meshes: [
        ...placements.flatMap((p) => p.meshes),
        ...(slabs?.meshes ?? []),
        ...(inset?.meshes ?? []),
        ...(boundaries?.meshes ?? []),
        ...(roofs?.meshes ?? []),
      ],
      setDoors: boundaries?.setDoors ?? (() => {}),
      setView(cameraPosition: Vector3, interior: boolean) {
        boundaries?.setView(cameraPosition, interior);
        for (const node of inset?.roots ?? [])
          if (node.metadata.role === "roof") node.setEnabled(!interior);
        insetCutaway?.update(cameraPosition, interior);
        roofs?.setVisible(!interior);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
/** Shared star/fill only. Laboratory room fixtures never appear on authored instances. */
export function createConstructionLighting(
  scene: Scene,
  meshes: AbstractMesh[],
) {
  const fill = new HemisphericLight("construction-fill", Vector3.Up(), scene);
  fill.intensity = 0.35;
  fill.groundColor = new Color3(0.04, 0.06, 0.11);
  const Sun = shareCrewBounds(new URLSearchParams(globalThis.location?.search))
    ? CrewSun
    : DirectionalLight;
  const sun = new Sun("construction-star", new Vector3(-0.6, -1, 0.45), scene);
  sun.position.set(18, 30, -18);
  sun.intensity = 2.1;
  // Fit to the complete caster list in light space. Camera near/far change on
  // zoom and must not alter shadow depth precision or the effective bias.
  sun.autoCalcShadowZBounds = true;
  protectPbrLight(sun, 0);
  protectPbrLight(fill, 1);
  const shadow = new ShadowGenerator(1024, sun);
  shadow.usePercentageCloserFiltering = true;
  shadow.bias = 0.0035;
  shadow.normalBias = 0.015;
  const initialShadowMap = shadow.getShadowMap();
  if (initialShadowMap)
    initialShadowMap.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  let shadowDirty = true;
  const markShadowDirty = () => {
    shadowDirty = true;
    const map = shadow.getShadowMap();
    if (map) {
      if (map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE)
        map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      map.resetRefreshCounter();
    }
  };
  let lastDirX = Number.NaN,
    lastDirY = Number.NaN,
    lastDirZ = Number.NaN,
    lastPosX = Number.NaN,
    lastPosY = Number.NaN,
    lastPosZ = Number.NaN,
    lastSunShadowEnabled: boolean | undefined,
    lastSunEnabled: boolean | undefined,
    lastSceneShadowsEnabled: boolean | undefined,
    lastSceneLightsEnabled: boolean | undefined,
    lastBias = Number.NaN,
    lastNormalBias = Number.NaN;
  const casterTransforms = createShadowCasterTransformCache();
  // The shadow picture and its projection are a pair. Babylon would fit the
  // projection to all casters again in every frame, also under an old picture.
  let fit = true;
  // A new render id for the main pass used to fit all the corners again
  // just after the shadow draw. Keep that exact fit only for its own camera
  // and frame. A new shadow draw, even in the same frame, always fits first.
  let fittedFrame = -1,
    fittedCamera: typeof scene.activeCamera = null;
  initialShadowMap?.onAfterUnbindObservable.add(() => {
    fittedFrame = scene.getFrameId();
    fittedCamera = scene.activeCamera;
  });
  sun.needProjectionMatrixCompute = () => {
    if (!fit) return false;
    if (
      scene.activeCamera !== fittedCamera ||
      shadow.getShadowMap() !== initialShadowMap ||
      scene.getEngine().currentRenderPassId === initialShadowMap?.renderPassId
    )
      fittedFrame = -1;
    return fittedFrame !== scene.getFrameId();
  };
  const refreshCasterBounds = scene.onBeforeRenderObservable.add(() => {
    const sunEnabled = sun.isEnabled();
    fit = true;
    if (
      !Object.is(sun.direction.x, lastDirX) ||
      !Object.is(sun.direction.y, lastDirY) ||
      !Object.is(sun.direction.z, lastDirZ) ||
      !Object.is(sun.position.x, lastPosX) ||
      !Object.is(sun.position.y, lastPosY) ||
      !Object.is(sun.position.z, lastPosZ) ||
      sun.shadowEnabled !== lastSunShadowEnabled ||
      sunEnabled !== lastSunEnabled ||
      scene.shadowsEnabled !== lastSceneShadowsEnabled ||
      scene.lightsEnabled !== lastSceneLightsEnabled ||
      !Object.is(shadow.bias, lastBias) ||
      !Object.is(shadow.normalBias, lastNormalBias)
    ) {
      lastDirX = sun.direction.x;
      lastDirY = sun.direction.y;
      lastDirZ = sun.direction.z;
      lastPosX = sun.position.x;
      lastPosY = sun.position.y;
      lastPosZ = sun.position.z;
      lastSunShadowEnabled = sun.shadowEnabled;
      lastSunEnabled = sunEnabled;
      lastSceneShadowsEnabled = scene.shadowsEnabled;
      lastSceneLightsEnabled = scene.lightsEnabled;
      lastBias = shadow.bias;
      lastNormalBias = shadow.normalBias;
      shadowDirty = true;
    }
    if (
      !scene.shadowsEnabled ||
      !scene.lightsEnabled ||
      !sun.shadowEnabled ||
      !sunEnabled
    )
      return;
    // Disabled deck/roof banks aren't evaluated by Scene, but the directional
    // fit still visits the complete registered list. Keep their world bounds
    // current too, so a view switch or ship rotation cannot change precision.
    const map = shadow.getShadowMap();
    const { dirty } = casterTransforms.update(map?.renderList ?? []);
    fit = dirty || shadowDirty;
    if (fit) {
      casterTransforms.refreshHidden();
      shadowDirty = false;
      if (map) {
        if (map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE)
          map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        map.resetRefreshCounter();
      }
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(refreshCasterBounds);
    casterTransforms.dispose();
  });
  /** Without `casts` they get the shadows of others, and have none of their own. */
  const addActor = (actors: AbstractMesh[], casts = true) => {
    let added = false;
    for (const mesh of actors) {
      if (mesh.metadata?.glowOccluder === true) continue;
      // Tiny hair strands alias into dark bands over the pixel face. Keep the
      // face lit and casting while leaving shadow reception to the head shell.
      mesh.receiveShadows = !/^crew\.face(?:\.\d+)?$/.test(
        mesh.material?.name ?? "",
      );
      if (!casts) {
        shadow.removeShadowCaster(mesh, false);
        continue;
      }
      shadow.addShadowCaster(mesh);
      added = true;
    }
    if (added) markShadowDirty();
  };
  let structure = [...meshes];
  addActor(structure);
  return {
    replaceStructure(next: AbstractMesh[]) {
      for (const mesh of structure) shadow.removeShadowCaster(mesh);
      structure = [...next];
      addActor(structure);
      markShadowDirty();
    },
    primaryLight: sun,
    globalLights: [sun, fill] as const,
    addActor,
    update(_blend: number, _x: number, _y: number) {},
    getLocalLightSources(_allowed = true): ManagedLocalLight[] {
      return [];
    },
  };
}
