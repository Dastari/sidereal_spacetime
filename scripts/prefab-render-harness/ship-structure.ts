/** Review of ship structure (#509): a ship of today, or with `new` the same ship built
 * from layers, both through the game's own presentation. */
import { hullPaint } from "@sidereal/content/ship-hull-paint";
import { Engine } from "@babylonjs/core/Engines/engine";
import { EngineInstrumentation } from "@babylonjs/core/Instrumentation/engineInstrumentation";
import "@babylonjs/core/Engines/AbstractEngine/abstractEngine.timeQuery";
import "@babylonjs/core/Engines/Extensions/engine.query";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { pilotDesiredMotion, solveFlight } from "@sidereal/sim/ifcs";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { configureShipGlass } from "../../packages/render/src/prefab-ship/ship-glass";
import {
  configureShipBatches,
  tintShipPaint,
} from "../../packages/render/src/prefab-ship/ship-palette";
import { configureStructuralDetail } from "../../packages/render/src/prefab-ship/structural-detail";
import { publishedShipAccessBytes } from "../../packages/render/src/prefab-ship/wayfarer-access-assets";
import { loadPrefabShipPresentation } from "../../packages/render/src/prefab-ship-presentation";
import { createRemoteShipExteriors } from "../../packages/render/src/prefab-ship/remote-exteriors";
import {
  componentPaint,
  componentWears,
} from "@sidereal/content/ship-component-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  fleetBytes,
  fleetSurface,
} from "../../packages/render/src/prefab-ship/fleet-components";
import kitPins from "../../packages/render/src/prefab-ship/orbital-kit.json";
import {
  coatingUV,
  orbitalSurface,
} from "../../packages/render/src/prefab-ship/orbital-surface";
import { partLooks } from "../../packages/render/src/prefab-ship/part-looks";
import {
  authoredThemeSlot,
  loadAuthoredStudy,
} from "../../packages/render/src/prefab-ship/wayfarer-authored-study";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createVoxelCrewOutfit } from "../../packages/render/src/crew/voxel-crew-outfit";
import { createShipLanding } from "../../packages/render/src/structure/landing";
import { prefabExteriorAssetIdForDocument } from "@sidereal/sim/ship-exterior";
import { groundUnder } from "@sidereal/sim/structure/landing";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";

import { configureShipSkin } from "../../packages/render/src/structure/skin";
import { configureShipStructure } from "../../packages/render/src/structure/switch";

const params = new URLSearchParams(location.search),
  view = params.get("view") === "flight" ? "flight" : "deck",
  /** `far`: the ship as other players see it, near and far. */
  far = params.get("view") === "far",
  shipId = params.get("prefab") ?? "fed.s.wren",
  /** `plan`: a document of its own from `output/ship-plans`. */
  plan = params.get("plan"),
  source = (
    plan
      ? await (await fetch(`/assets/ship-plans/${plan}.json`)).json()
      : prefabById(shipId)!
  ) as ShipPrefabDocumentV1,
  theme = (params.get("theme") ??
    source.theme) as ShipPrefabDocumentV1["theme"],
  engine = new Engine(
    document.getElementById("view") as HTMLCanvasElement,
    true,
    // `measure`: frames as the game draws them, not kept for a picture.
    { preserveDrawingBuffer: !params.has("measure"), stencil: true },
  ),
  scene = new Scene(engine);
{
  // Another name on the boards: `name=HIGH PAD`.
  const name = params.get("name"),
    doc = prefabById(shipId);
  if (name && doc) (doc.markings as { name: string }).name = name;
}
scene.useRightHandedSystem = true;
scene.clearColor = new Color4(0.012, 0.016, 0.024, 1);
scene.environmentTexture = new HDRCubeTexture(
  "/assets/materials/frontier-workshop.hdr",
  scene,
  128,
  false,
  true,
  false,
  true,
);
scene.environmentIntensity = 0.28;
// As in the game.
configureShipGlass(scene, params);
configureShipBatches(scene, params);
configureStructuralDetail(scene, params);
configureShipStructure(
  scene,
  new URLSearchParams({
    shipStructure: params.has("new") ? "new" : "old",
    shipCockpit: params.get("cockpit") ?? "",
    shipParts: params.get("parts") ?? "",
  }),
);
// `skin=off`: plain paint, without the detail maps; `small`: maps of half the size.
configureShipSkin(scene, {
  off: params.get("skin") === "off",
  small: params.has("small"),
});
const camera = new ArcRotateCamera(
  "deck",
  0,
  RPG_BETA,
  47,
  Vector3.Zero(),
  scene,
);
camera.fov = 0.5;
const sky = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
sky.intensity = 0.55;
sky.groundColor = new Color3(0.12, 0.13, 0.16);
const sun = new DirectionalLight("key", new Vector3(-0.45, -1, -0.35), scene);
sun.intensity = 1.3;
if (params.has("star")) {
  // The star and the fill of the flight view, see `createConstructionLighting`.
  sky.direction.set(0, 1, 0);
  sky.intensity = 0.35;
  sky.groundColor.set(0.04, 0.06, 0.11);
  sun.direction.set(-0.6, -1, 0.45);
  sun.intensity = 2.1;
}
const cabin = cabinLighting(scene, [sky, sun]);

interface Shot {
  x: number;
  y: number;
  orbit?: number;
  zoom?: number;
  height?: number;
  beta?: number;
}
/** Orbit 0 looks to the bow; 90 looks to port. */
function aim(
  [x, y, z]: [number, number, number],
  orbit: number,
  zoom: number,
  beta = RPG_BETA,
) {
  camera.alpha = Math.PI / 2 - (orbit * Math.PI) / 180;
  camera.beta = beta;
  camera.radius = zoom / Math.tan(camera.fov / 2);
  camera.minZ = 0.2;
  camera.maxZ = 4000;
  camera.target.set(x, y, z);
}
/** What the last picture cost. */
function counts() {
  const active = scene.getActiveMeshes(),
    seen: Record<string, [draws: number, triangles: number]> = {};
  let triangles = 0,
    draws = 0;
  for (let i = 0; i < active.length; i++) {
    const m = active.data[i] as Mesh,
      n = (m.getTotalIndices() / 3) * Math.max(1, m.thinInstanceCount || 1),
      s = (seen[
        m.metadata?.shipStructure
          ? "structure"
          : m.name.startsWith("prefab-doors:")
            ? "doors"
            : m.name.startsWith("ship-landing:")
              ? "landing"
              : "ship"
      ] ??= [0, 0]);
    if (!(m.layerMask & camera.layerMask)) continue;
    draws++;
    triangles += n;
    s[0]++;
    s[1] += n;
  }
  return { draws, triangles, seen };
}
async function otherShip() {
  const doc = prefabById(shipId)!,
    // `plan`: a ship that its owner has changed, by the name that its outside travels under.
    changed = plan && prefabExteriorAssetIdForDocument(doc, source),
    [ox, oy] = prefabOrigin(source),
    ship = { shipId: "other", x: 0, y: 0 },
    failed: string[] = [],
    snapshot = {
      epoch: 1,
      shipMotion: [ship],
      shipDescription: [
        {
          shipId: ship.shipId,
          publishedExteriorAssetId: changed || `prefab:${doc.id}`,
          appearanceRevision: BigInt(doc.revision),
        },
      ],
    },
    remote = createRemoteShipExteriors(
      scene,
      {
        getSnapshot: () => snapshot,
        subscribeTable: () => () => {},
        sampleShip: () => ({ ...ship, heading: 0 }),
      },
      {
        localShipId: () => undefined,
        accessResolver: publishedShipAccessBytes,
        onError: (e) => failed.push(String(e)),
      },
    );
  let now = 0;
  const step = () => {
    remote.update(
      { x: 0, y: 0 },
      (now += 50),
      camera,
      innerHeight,
      undefined,
      undefined,
      undefined,
      new Set(params.has("dark") ? [ship.shipId] : []),
    );
    scene.render();
  };
  return async ({ x, y, orbit = 0, zoom = 7 }: Shot) => {
    aim([oy - y, 0.9, -(x - ox)], orbit, zoom);
    step();
    await remote.settled();
    const waiting = () =>
      remote
        .diagnostics()
        .ships.some((s) => !s.loaded || s.fullPending || s.accessPending);
    // The far version is worked out beside the game; it may come later.
    for (let i = 0; i < 90 || (i < 900 && waiting()); i++) {
      step();
      await new Promise(requestAnimationFrame);
    }
    await scene.whenReadyAsync();
    step();
    return {
      ...counts(),
      failed,
      tier: remote.diagnostics().ships.map((s) => s.tier),
    };
  };
}

/** `alone=module.radiator.lg,drive.ion-drive.md`: these parts beside each other, without a
 * ship. With `parts=old` in the shape and paint of the kit. */
async function alone(ids: string[]) {
  const pins = new Map(kitPins.pieces.map((pin) => [pin.id, pin])),
    was = new Map(
      await Promise.all(
        ids.map(async (id) => {
          const pin = pins.get(id)!;
          const bytes = await fleetBytes(pin.sha256, pin.bytes);
          return [id, { ...pin, bytes }] as const;
        }),
      ),
    ),
    looks = await partLooks(was),
    finish = orbitalSurface(scene, await fleetSurface()),
    seen = params.get("parts") === "old" ? was : new Map([...was, ...looks]),
    gap = Number(params.get("gap") ?? 4),
    root = new TransformNode("parts", scene);
  const loaded = await loadAuthoredStudy(
    scene,
    [...seen].map(([id, { sha256, triangles }]) => ({
      id,
      file: id,
      frame: "piece-local" as const,
      boundsMin: [-9, -9, -9] as [number, number, number],
      boundsMax: [9, 9, 9] as [number, number, number],
      triangles,
      sha256,
      materials: [],
    })),
    ids.map((piece, i) => ({
      piece,
      object: `propulsion:${piece}`,
      region: piece,
      role: "equipment",
      view: "both" as const,
      matrix: [
        [1, 0, 0, i * gap],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
    })),
    {},
    [0, 0],
    async ({ id }) => seen.get(id)!.bytes,
    {
      parent: root,
      themed: true,
      reuseSources: true,
      paintKit: seen,
      named: (piece, name) => componentWears(theme, piece, name),
      transformGeometry: (row, geometry, transform, material) => ({
        transform,
        geometry: geometry.uvs
          ? {
              ...geometry,
              uvs: coatingUV(
                row.piece,
                material,
                geometry.uvs,
                geometry.positions,
                row.matrix,
                geometry.normals,
              ),
            }
          : geometry,
      }),
    },
  );
  const burn = params.get("burn") === "ahead" ? 1 : Number(params.get("burn"));
  for (const mesh of loaded.meshes) {
    const material = mesh.material as PBRMaterial,
      lamp = authoredThemeSlot(material.name, {});
    finish(mesh, material, "flight");
    const slots = SHIP_THEMES[theme].slots,
      old = params.get("parts") === "old";
    tintShipPaint(mesh, (name, piece) => {
      const own = !old && componentPaint(theme, piece!, name);
      const slot = authoredThemeSlot(name, {});
      return (
        own || (slot ? slots[slot].colour : hullPaint(SHIP_THEMES[theme], name))
      );
    });
    if (lamp === "emit_a" || lamp === "emit_b")
      material.emissiveColor = Color3.FromArray(
        SHIP_THEMES[theme].slots[lamp].colour,
      );
    if (mesh.metadata.driveSource) material.emissiveIntensity = 3 * burn;
  }
  return async ({ x, y, orbit = 0, zoom = 7, height = 0, beta }: Shot) => {
    aim([x, height, -y], orbit, zoom, beta);
    await scene.whenReadyAsync();
    scene.render();
    scene.render();
    return counts();
  };
}

void (async () => {
  const parts = params.get("alone")?.split(",");
  if (parts) {
    Object.assign(window, {
      __kit: { look: await alone(parts), scene, engine },
      __kitReady: true,
    });
    return;
  }
  if (far) {
    Object.assign(window, {
      __kit: { look: await otherShip(), scene, engine },
      __kitReady: true,
    });
    return;
  }
  const doc = { ...source, theme },
    catalog = defaultPrefabComponentCatalog(),
    root = new TransformNode("ship", scene),
    shown = (await loadPrefabShipPresentation(
      scene,
      root,
      JSON.stringify({ prefab: { document: doc, catalog: catalog.revision } }),
      undefined,
      undefined,
      publishedShipAccessBytes,
      view === "deck",
    ))!,
    [ox, oy] = prefabOrigin(doc);
  /** Metres of the plan of this ship to a place in the picture. */
  const place = (node: TransformNode, text: string) => {
    const [x, y, turn = 0] = text.split(",").map(Number) as [
      number,
      number,
      number?,
    ];
    node.position.set(oy - y, 0, ox - x);
    node.rotation.y = (turn * Math.PI) / 180;
  };
  // `beside=fed.s.wren-plan:x,y;…`: more ships, the middle of their decks there.
  const all = [shown];
  for (const ship of params.get("beside")?.split(";") ?? []) {
    const [other, at] = ship.split(":") as [string, string];
    const second = new TransformNode("second ship", scene);
    all.push(
      (await loadPrefabShipPresentation(
        scene,
        second,
        JSON.stringify({
          prefab: { document: prefabById(other)!, catalog: catalog.revision },
        }),
        undefined,
        undefined,
        publishedShipAccessBytes,
        view === "deck",
      ))!,
    );
    place(second, at);
  }
  // `person=x,y,degrees`: somebody of 1.8 m, as a measure.
  const stands = params.get("person");
  if (stands) {
    const feet = new TransformNode("person", scene),
      crew = await createVoxelCrewVisual(scene, feet),
      outfit = createVoxelCrewOutfit(scene, crew),
      look = {
        equippedComponents: characterEquipmentFromInventory(
          INVENTORY_DEFINITIONS.filter(({ id }) =>
            params.get("wears")?.split(",").includes(id),
          ).map(({ id, equipSlot }) => ({
            definitionId: id,
            equipmentSlot: equipSlot!,
          })),
        ),
      };
    crew.customize(look);
    outfit.apply(look);
    place(feet, stands);
  }
  // `open`: how far the doors stand open. Without it the room doors are half open,
  // so that both leaves and the way through show.
  const open = Number(params.get("open") ?? 0.43),
    /** Moves the doors on by some seconds: all of them, or the inner ones. */
    doors = (dt: number, locks = false, to = true) => {
      for (const ship of all)
        ship.updateDoors({
          logic: new Map(
            ship
              .doors()
              .filter(({ airlock }) => locks || !airlock)
              .map(({ id }) => [id, to]),
          ),
          dt,
          nowMs: 0,
          actors: [],
        });
    };
  doors(open * 0.7, params.has("open"));
  // `bow`: a station core with its landing pad; `bow=open`: somebody stands at that door.
  const bow = params.get("bow");
  if (bow !== null)
    for (const ship of all) {
      ship.setBowDoor?.(true);
      ship.updateDoors({
        dt: 1,
        nowMs: 0,
        actors: bow === "open" ? [{ x: 2, y: 6.2 }] : [],
      });
    }
  // `gear=0.6`: struts and stairs that far out; `gear=1` stands. `pad`: a plain floor of
  // metre tiles under it. `__kit.gear(out, load, stairs)` moves them.
  const landing = params.has("gear")
    ? createShipLanding(scene, root, doc, catalog, {
        theme,
        far: params.has("gearfar"),
      })
    : undefined;
  const gear = (out: number, load = out < 1 ? 0 : 1, stairs = out) => {
    landing?.setStruts(out, load);
    landing?.setStairs(stairs);
  };
  if (landing) gear(Number(params.get("gear")));
  if (params.has("pad")) {
    const under = groundUnder(!!structureOfShip(doc, catalog).small) / 16,
      tile = CreateBox("pad", { width: 0.97, depth: 0.97, height: 0.2 }, scene),
      grey = new PBRMaterial("pad", scene),
      places: number[] = [],
      size = 30;
    grey.albedoColor.set(0.075, 0.085, 0.11);
    grey.metallic = 0;
    grey.roughness = 0.75;
    tile.material = grey;
    for (let i = -size; i < size; i++)
      for (let j = -size; j < size; j++)
        places.push(
          1,
          0,
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
          0,
          i + 0.5,
          under - 0.1,
          j + 0.5,
          1,
        );
    tile.thinInstanceSetBuffer("matrix", Float32Array.from(places), 16);
    tile.alwaysSelectAsActiveMesh = true;
  }
  if (view === "deck") {
    cabin.structure(root.getChildMeshes());
    cabin.update(true);
  }
  if (params.has("dark") || params.has("off") || params.has("alarm"))
    shown.updateSystems(
      {
        shipId: doc.id,
        revision: 1n,
        dark: params.has("dark"),
        ...(params.has("off") && {
          power: {
            corePowered: false,
            brownout: true,
            generationW: 0,
            energyJ: 0,
          },
        }),
        ...(params.has("alarm") && {
          pressureWarnings: [params.get("alarm") || doc.rooms[0]!.id],
        }),
      },
      1000,
      true,
    );
  // `covers=engines,radiators,thrusters,dishes`: the covers over these parts.
  const covers = params.get("covers");
  if (covers) {
    shown.setCovers?.(covers);
    const from = Date.now();
    while (
      !scene.transformNodes.some(
        (n) => /^ship-covers:/.test(n.name) && n.isEnabled(),
      )
    ) {
      if (Date.now() - from > 60_000) throw Error("The covers did not load");
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  // `burn`: what the flight computer fires. `ahead` or a number is the pilot's throttle from
  // rest, `turn` a turn to port from rest, `stop` all keys released at full speed. `hot`: the
  // engines are overheated.
  const burn = params.get("burn"),
    actuators = burn ? firing(burn) : [];
  function firing(how: string) {
    const flight = compilePrefabFlight(doc, catalog),
      { forward, reverse } = SHIP_FLIGHT_SPEED,
      throttle = how === "ahead" ? 1 : Number(how) || 0,
      motion = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
    if (!throttle && how !== "turn" && how !== "stop" && how !== "0")
      throw Error("burn is ahead, turn, stop or a number");
    if (how === "stop") motion.vy = forward;
    const { commands } = solveFlight(
      motion,
      pilotDesiredMotion(
        motion,
        { throttle, turn: how === "turn" ? 1 : 0 },
        forward,
        reverse,
        PREFAB_FLIGHT_PROFILE.maxAngularSpeed,
      ),
      flight.mass,
      flight.actuators,
      true,
      PREFAB_FLIGHT_PROFILE,
      flight.envelope,
    );
    const set = new Map(commands.map((c) => [c.id, c.throttle]));
    return flight.actuators.map((a) => ({ ...a, throttle: set.get(a.id)! }));
  }
  let now = 0;
  const look = async ({
    x,
    y,
    orbit = 0,
    zoom = 7,
    height = 0.9,
    beta,
  }: Shot) => {
    engine.stopRenderLoop();
    aim([oy - y, height, -(x - ox)], orbit, zoom, beta);
    await scene.whenReadyAsync();
    // Only the last two pictures are drawn: a software picture is slow.
    for (let i = 0; burn && i < 30; i++)
      shown.updateExhaust(actuators, (now += 50), params.has("hot"));
    scene.render();
    scene.render();
    return counts();
  };
  /** Draw frame after frame and say what they cost, in milliseconds. */
  const measure = async (frames: number) => {
    const gpu = new EngineInstrumentation(engine),
      cpu: number[] = [],
      graphics: number[] = [],
      between: number[] = [],
      half = (list: number[]) =>
        list.sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
    gpu.captureGPUFrameTime = !!engine.getCaps().timerQuery;
    // The first frames build shaders and wait for the first answer of the card.
    for (let i = -Math.min(60, frames), last = 0; i < frames; i++) {
      const at = await new Promise<number>(requestAnimationFrame),
        start = performance.now();
      if (burn) shown.updateExhaust(actuators, (now += 16));
      scene.render();
      if (i >= 0) {
        cpu.push(performance.now() - start);
        if (last) between.push(at - last);
        const ns = gpu.gpuFrameTimeCounter.current;
        if (ns > 0) graphics.push(ns / 1e6);
      }
      last = at;
    }
    gpu.dispose();
    // Many browsers give no timer of the card, and the screen caps the rate. So draw
    // several pictures at once and wait until the card has finished them all: that is
    // processor and card one after the other, the most a picture can cost.
    const gl = (engine as unknown as { _gl: WebGL2RenderingContext })._gl,
      point = new Uint8Array(4),
      finish = () =>
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, point),
      whole: number[] = [],
      pictures = 8;
    for (let i = -2; i < frames / 12; i++) {
      await new Promise(requestAnimationFrame);
      finish();
      const start = performance.now();
      for (let k = 0; k < pictures; k++) scene.render();
      finish();
      if (i >= 0) whole.push((performance.now() - start) / pictures);
    }
    return {
      whole: half(whole),
      gpu: half(graphics),
      answers: graphics.length,
      cpu: half(cpu),
      frame: half(between),
      size: [engine.getRenderWidth(), engine.getRenderHeight()],
      card: engine.getGlInfo().renderer,
      ...counts(),
    };
  };
  /** Turns guns, each by its mount and in degrees from where it rests. */
  const guns = (to: Record<string, number>) =>
    shown.activeMounts?.(
      new Set(),
      new Map(
        Object.entries(to).map(([id, d]) => [
          `mount:${id}`,
          (d * Math.PI) / 180,
        ]),
      ),
    );
  Object.assign(window, {
    __kit: { look, measure, scene, engine, shown, doors, gear, guns },
    __kitReady: true,
  });
})().catch((e: unknown) => {
  Object.assign(window, { __kitError: String(e) });
  console.error(e);
});
addEventListener("resize", () => engine.resize());
