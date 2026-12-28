/**
 * Review scene for the station kit: a station plan drawn by the game's own
 * station view with the kit files, seen by its deck camera. No server. For what the game has no
 * such view of; rooms as players see them come from station-room.ts, the same page without `parts`.
 *   station-kit.html?parts&faction=riftjack
 *   window.__kit.look({ x, y, deck, orbit, zoom, people, crew, outside })
 */
import { HOME_PAD, HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin, type ShipThemeId } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createPrefabShipView } from "@sidereal/render/prefab-ship";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { fitBerth, shipDockProfile } from "@sidereal/sim/station-docking";
import {
  hostedStation,
  nameHomeStations,
} from "@sidereal/sim/station-structure";
import { stationSections } from "@sidereal/sim/station-sections";
import {
  fanPlan,
  smallPlan,
  stretchedKeystone,
} from "../../packages/render/src/station/sample-plans";
import { configureShipStructure } from "../../packages/render/src/structure/switch";
import { isFederationFleet } from "../../packages/render/src/prefab-ship/federation-fleet-access";
import {
  createStationDockingView,
  openHangars,
} from "../../packages/render/src/station-docking";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import {
  NELCYNDA_FURNISH,
  TUMBE_FURNISH,
  type StationFurnish,
} from "@sidereal/content/station-furnish";
import { loadCanvasFonts } from "../../packages/canvas-ui/src/typography";
import { cabinLighting } from "../../packages/render/src/cabin-lighting";
import { RPG_BETA } from "../../packages/render/src/camera";
import { createSeePlayer } from "../../packages/render/src/see-player";
import {
  createShipArea,
  openRoundShip,
  type ShipFrame,
} from "../../packages/render/src/see-ship";
import { createStationExteriors } from "../../packages/render/src/station/exterior";
import { createStationFailingLights } from "../../packages/render/src/station-failing-lights";
import { createStationSmallLife } from "../../packages/render/src/station-small-life";
import { createStationView } from "../../packages/render/src/station/station-view";
import { attachStationShops } from "../../packages/render/src/station-shops/attach";
import { attachStationSigns } from "../../packages/render/src/station-signs/attach";
import { createVoxelCrewVisual } from "../../packages/render/src/crew/voxel-crew";
import { createVoxelCrewOutfit } from "../../packages/render/src/crew/voxel-crew-outfit";
import {
  stationKit,
  stationPiecesFromKit,
} from "../../packages/render/src/station-kit/game-kit";
import { stationFurnishPaintSets } from "../../packages/render/src/station-furnish/furnish";
import { attachStationArmoury } from "../../packages/render/src/station-armoury/goods";
import { createArenaConsoles } from "../../packages/render/src/station-drones/console";
import { droneModelUrl } from "../../packages/render/src/station-drones/scene";
import type { StationVessel } from "../../packages/render/src/station/vessel";
import {
  attachStationBatteryLamps,
  stationPiecesWithBatteryLamps,
} from "../../packages/render/src/station-battery-lamps";
import {
  attachStationMachines,
  stationPiecesWithoutMachineParts,
} from "../../packages/render/src/station-machines";
import { stationFurnishPieces } from "../../packages/render/src/station-furnish/game-furnish";

import { attachStationCranes } from "../../packages/render/src/cranes";
import { createFactoryScene } from "../../packages/render/src/station-factory/scene";
import { LINE_DESIGNS, lineRoom } from "@sidereal/sim/factory-line-designs";
import { stationDeckId, wingToStation } from "@sidereal/sim/station-structure";
import { lineRow } from "../station-ways-review/line-row";
import { FREIGHTER_FURNISH, freighterHall } from "./freighter-hall";
import { reviewCranes } from "./station-cranes";

const params = new URLSearchParams(location.search);
/** `?plan=` shows a station that nobody designed by hand. */
const plan =
  {
    outpost: () => TUMBE_PLAN,
    nelcynda: () => NELCYNDA_PLAN,
    // The pad that a player built, at the bow of their station core.
    home: () => HOME_PAD_PLAN,
    small: smallPlan,
    fan: fanPlan,
    // A gantry and a crane in the hold of a large ship.
    freighter: freighterHall,
    large: () => stretchedKeystone(1.5, 1.25),
    // Keystone with the furniture of another revision, from a file beside this one.
    before: () => ({
      ...KEYSTONE_PLAN,
      gantries: undefined,
      cranes: undefined,
    }),
  }[params.get("plan") ?? ""]?.() ?? KEYSTONE_PLAN;
const furnish =
  plan === NELCYNDA_PLAN
    ? NELCYNDA_FURNISH
    : plan === TUMBE_PLAN
      ? TUMBE_FURNISH
      : plan.id === FREIGHTER_FURNISH.plan
        ? FREIGHTER_FURNISH
        : params.get("plan") === "before"
          ? ((await (
              await fetch("tmp-before-furnish.json")
            ).json()) as StationFurnish)
          : undefined;
if (plan !== KEYSTONE_PLAN && plan !== HOME_PAD_PLAN)
  hostedStation(
    { stationId: "keystone", planId: plan.id, planRevision: plan.revision },
    () => ({ plan, ...(furnish && { furnish }) }),
  );
nameHomeStations([
  {
    stationId: "keystone",
    planId: "home-pad",
    name: params.get("name") ?? "Copper Yard",
  },
]);
const engine = new Engine(
  document.getElementById("view") as HTMLCanvasElement,
  true,
  { preserveDrawingBuffer: true },
);
const scene = new Scene(engine);
scene.useRightHandedSystem = true;
// `?deep`: ships with the hull whose lower part hangs under the deck.
configureShipStructure(
  scene,
  new URLSearchParams({ shipStructure: params.has("deep") ? "new" : "old" }),
);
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
/** `?see`: what hides a ship opens in dots, as in the game. Before the first material. */
const opening = params.has("see") ? createSeePlayer(scene) : undefined;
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
cabinLighting(scene, [sky, sun]);
/** The player's choice for glow; `?noglow` starts without. */
const glow = { on: !params.has("noglow") };

interface Look {
  x: number;
  y: number;
  deck?: number;
  /** Camera turn in degrees; 0 looks north, 90 looks west. */
  orbit?: number;
  /** Half the height of the view in metres; the game starts at 12. */
  zoom?: number;
  people?: [number, number][];
  /** Every room of the deck at once, roofs off and near walls cut. */
  all?: boolean;
  /** Crew that is drawn, standing still: place, degrees (0 looks south) and the
   * clothes. Doors open for them as well. */
  crew?: {
    at: [number, number];
    turn?: number;
    uniform?: string;
    /** Metres over the floor, on a gantry. */
    up?: number;
  }[];
  /** Seconds since the cranes began to carry crates, see station-cranes.ts. */
  cranes?: number;
  /** The shared clock in milliseconds, for lamps that nobody maintains; left out: they burn steady. */
  clock?: number;
  /** What is left on the shelves that are not full. */
  stock?: { shopId: string; definitionId: string; left: number }[];
  /** The station from space, as from a ship. */
  outside?: boolean;
  /** Straight from above, as from the helm of a ship; `zoom` is then the helm's own. */
  helm?: boolean;
  /** Where the ship is, for the rooms that are looked into through the glass. */
  viewer?: [number, number];
  /** Ships made fast at a berth: prefab and berth. */
  /** `out`: metres still to go to the berth. */
  ships?: [prefab: string, berth: string, out?: number][];
  /** Drones that stand in the arena, for the drone consoles. */
  standing?: number;
  /** What every battery holds, 0..1, and whether it fills. Below 0 it is switched off. */
  charge?: number;
  charging?: boolean;
  /** Machines that are switched off, and what part of their power the reactors give. */
  resting?: string[];
  load?: number;
  /** Seconds that the drips and lost machines have gone on. */
  small?: number;
  /** Rooms without power; the whole power section of each goes dark. */
  dark?: string[];
}

void (async () => {
  const started = performance.now(),
    factionId = params.get("faction") ?? "federation",
    dressed = async (far: boolean) => ({
      ...(await stationPiecesFromKit(far, factionId)),
      ...(params.has("empty") ? {} : await stationFurnishPieces()),
      // Every outside wall by itself, for a comparison.
      ...(params.has("panels") && { front: undefined }),
    }),
    paintSets = stationFurnishPaintSets(),
    pieces = await dressed(false),
    loadedMs = performance.now() - started;
  const root = new TransformNode("station", scene),
    input = {
      id: "keystone",
      planId: plan.id,
      planRevision: plan.revision,
      factionId,
    };
  const view = createStationView(scene, root, input, {
      pieces: stationPiecesWithoutMachineParts(
        stationPiecesWithBatteryLamps(pieces),
      ),
      paintSets,
      glow: () => glow.on,
    }),
    batteries = attachStationBatteryLamps(
      scene,
      view,
      pieces.fixture!["equipment:battery"]!,
    ),
    machines = attachStationMachines(scene, view),
    // Goods and people of the shops, unless the bare rooms are wanted.
    shops = params.has("empty") ? undefined : attachStationShops(scene, view),
    exteriors = createStationExteriors(scene, {
      glassFadeMs: Number(params.get("fade") ?? 0),
      glow: () => glow.on,
      pieces: () => dressed(!params.has("near")),
      paintSets,
    });
  const armoury = attachStationArmoury(scene, view);
  const cranes = attachStationCranes(scene, view);
  const smallLife = createStationSmallLife(scene, root, view);
  /** The production lines of the plan, at work. */
  const lines = params.has("lines")
    ? LINE_DESIGNS.flatMap((design) => {
        const room = plan.rooms.find(({ id }) => id === lineRoom(design.id)),
          wing = plan.wings.find(({ id }) => id === room?.wing);
        if (!room || !wing) return [];
        const [x, y] = wingToStation(wing, design.origin);
        return lineRow(
          design,
          {
            instanceId: input.id,
            deckId: stationDeckId(input.id, room.deck),
            x,
            y,
          },
          BigInt(Date.now()) * 1000n,
          params,
        );
      })
    : [];
  const factory = createFactoryScene(
    scene,
    root,
    ({ deckId }) => {
      const at = Number(deckId.split("deck-")[1]);
      return at === shownDeck ? (at - 2) * plan.deckPitchM : undefined;
    },
    (mesh) => (mesh.layerMask |= 0x10000000),
  );
  let shownDeck = 2;
  let dark: ReadonlySet<string> = new Set();
  const consoles = params.has("empty")
      ? undefined
      : createArenaConsoles(scene, root, { modelUrl: droneModelUrl("scout") }),
    vessel = {
      station: view,
      dark: () => dark,
    } as unknown as StationVessel;
  // Signs draw their letters once, so the typefaces come first.
  await loadCanvasFonts();
  const signs = params.has("nosigns")
    ? undefined
    : attachStationSigns(scene, root, view, {
        furnished: !params.has("empty"),
      });
  const bodies: TransformNode[] = [];
  async function stand(crew: NonNullable<Look["crew"]>, height: number) {
    for (const body of bodies.splice(0)) body.setEnabled(false);
    for (const {
      at,
      turn = 0,
      uniform = "wardrobe-basic-jumpsuit",
      up = 0,
    } of crew) {
      const place = new TransformNode("crew", scene);
      place.position.set(at[0], height + up, -at[1]);
      // The body looks to -Z, which is north.
      place.rotation.y = Math.PI + (turn * Math.PI) / 180;
      const body = await createVoxelCrewVisual(scene, place, undefined, {
          shared: true,
          mannequin: true,
        }),
        outfit = createVoxelCrewOutfit(scene, body),
        worn = {
          bodyType: "female" as const,
          skin: "#8F5B41",
          hair: "#302329",
          hairStyle: "hair.bun" as const,
          equippedComponents: { uniform, boots: "wardrobe-basic-deck-boots" },
        };
      body.customize(worn);
      outfit.apply(worn);
      bodies.push(place);
      while (outfit.pending || !body.face.ready)
        await new Promise((done) => setTimeout(done, 50));
    }
  }
  if (plan === HOME_PAD_PLAN && !params.has("nocore")) {
    const core = prefabById("ind.s.station-core")!,
      [ox, oy] = prefabOrigin(core),
      at = new TransformNode("core", scene);
    at.position.set(HOME_PAD.length - ox, 0, oy);
    at.rotation.y = Math.PI / 2;
    await createPrefabShipView(
      scene,
      { ...core, theme: factionId as ShipThemeId },
      {
        catalog: defaultPrefabComponentCatalog(),
        view: "flight",
        parent: at,
      },
    );
  }
  const docks = createStationDockingView(scene),
    catalog = defaultPrefabComponentCatalog(),
    moored: TransformNode[] = [];
  /** Ships where the server would put them, with the collar out. */
  async function moor(
    ships: NonNullable<Look["ships"]>,
    outside: boolean,
    /** Height of the floor it stands on: a private hangar lies below its pad. */
    floorM = 0,
  ) {
    for (const place of moored.splice(0)) place.dispose();
    const docked = [];
    for (const [id, berthId, out = 0] of ships) {
      const doc = prefabById(id)!,
        result = fitBerth(
          plan,
          berthId,
          shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass),
        );
      if (!result.ok) throw Error(`${id} does not fit ${berthId}`);
      const { collarM, shiftM } = result.fit,
        { normal } = plan.berths.find((berth) => berth.id === berthId)!,
        pose = {
          ...result.fit.pose,
          x: result.fit.pose.x + normal[0] * out,
          y: result.fit.pose.y + normal[1] * out,
        },
        place = new TransformNode("moored", scene);
      place.position.set(pose.x, floorM, -pose.y);
      place.rotation.y = pose.heading;
      await createPrefabShipView(scene, doc, {
        catalog,
        view: "flight",
        parent: place,
        accessResolver: isFederationFleet(doc)
          ? async (piece) =>
              new Uint8Array(
                await (
                  await fetch(`/assets/wayfarer-access/r003/${piece.file}`)
                ).arrayBuffer(),
              )
          : undefined,
      });
      moored.push(place);
      docked.push({
        berthId,
        phase: out ? "assigned" : "docked",
        collarM,
        shiftM,
      });
    }
    const state = {
      revision: JSON.stringify([ships, outside]),
      stationId: "keystone",
      plan,
      factionId,
      pose: { x: 0, y: 0, heading: 0 },
      traffic: {
        taken: new Set(ships.map(([, b]) => b)),
        closed: new Set<string>(),
      },
      ships: docked,
      inside: !outside,
      floorSeen: (room: string) => !outside && view.rooms.visible.has(room),
    };
    // As the game opens it; `?closed` keeps the roof and the beam over the mouth.
    if (outside && !params.has("closed"))
      exteriors.setOpenRoofs("keystone", openHangars(state, { x: 0, y: 0 }));
    // The collar needs a few seconds to come out.
    for (let s = 0; s < 6; s++) {
      if (plan.berths.length)
        docks.update(
          state,
          { x: 0, y: 0 },
          s,
          true,
          outside ? "all" : "docked",
        );
      // The berths are drawn once the kit's files are there.
      await stationKit();
    }
  }
  const failing = createStationFailingLights(plan, view.materials);
  async function look({
    x,
    y,
    deck = 2,
    orbit = 0,
    zoom = 12,
    crew = [],
    people = crew.length ? crew.map(({ at }) => at) : [[x, y]],
    outside = false,
    helm = false,
    all = false,
    viewer: [vx, vy] = [1e4, 1e4],
    ships = [],
    standing = 0,
    dark: out = [],
    stock = [],
    charge = 1,
    charging = false,
    resting = [],
    load = 0.3,
    cranes: craneSeconds = 0,
    clock,
    small = 0,
  }: Look) {
    const a = (orbit * Math.PI) / 180,
      from = performance.now();
    root.setEnabled(!outside);
    shownDeck = deck;
    camera.alpha = Math.PI / 2 - a;
    camera.beta = helm ? 0.015 : RPG_BETA;
    camera.radius = zoom / Math.tan(camera.fov / 2);
    camera.minZ = Math.max(0.1, camera.radius * 0.02);
    camera.maxZ = 3000;
    camera.target.set(x, (deck - 2) * plan.deckPitchM + 0.8, -y);
    if (!outside) {
      const frame = {
        deck,
        player: people[0]!,
        toCamera: [Math.sin(a), -Math.cos(a)] as [number, number],
        people: people.map(([px, py]) => ({ deck, x: px, y: py })),
        dt: Infinity,
        ...(all && {
          overview: true,
          rooms: new Set(
            [...view.station.rooms.values()]
              .filter((room) => room.deck === deck)
              .map(({ id }) => id),
          ),
        }),
      };
      view.update(frame);
      signs?.update(frame, 0, true);
      shops?.look(deck, people[0]!);
      shops?.stock(stock);
      view.setDark((dark = new Set(out)));
      for (const [id, { rooms }] of stationSections(plan)?.sections ?? [])
        view.materials.light(
          id,
          out.some((room) => rooms.includes(room)) ? "emergency" : "mains",
        );
      failing?.update(clock ?? Date.now(), clock === undefined);
      consoles?.update(vessel, { standing, wave: 1 }, 0.1);
      const rows = plan.fixtures.map(({ id }) => ({
        deviceId: id,
        stationId: input.id,
        charge: Math.max(0, charge),
        perSecond: charging ? 1e-9 : 0,
        sinceMicros: 0n,
        working: charge >= 0,
      }));
      // The first time asks for the file. A look at one that fills waits for its light to run.
      for (let i = 0; i < 4; i++) {
        batteries.update(rows, { dt: 0.1, nowMs: 0, dark });
        view.addGlow(batteries.glows());
        machines.update(
          plan.fixtures.map(({ id }) => ({
            deviceId: id,
            stationId: input.id,
            running: !resting.includes(id),
            load,
          })),
          { dt: 0.1, dark, still: true },
        );
        await new Promise((done) => setTimeout(done));
      }
    }
    const { shown, crates } = reviewCranes(plan, craneSeconds);
    // The first times ask for the files.
    for (let i = 0; i < 60; i++) {
      cranes.update(shown, crates, i ? 0 : 0.1);
      factory.update(lines, 0.02);
      smallLife.update({ dt: 0, people: [] });
      if (i > 3 && !lines.length) break;
      await new Promise((done) => setTimeout(done, 50));
    }
    for (let s = 0; s < small; s += 0.05)
      smallLife.update({ dt: 0.05, people: [] });
    await stand(crew, (deck - 2) * plan.deckPitchM);
    const hull = () =>
      exteriors.update(
        outside ? [{ ...input, x: 0, y: 0, heading: 0 }] : [],
        { x: 0, y: 0 },
        undefined,
        camera,
        engine.getRenderHeight(),
        { x: vx, y: vy },
        true,
        false,
        true,
        clock,
        clock === undefined,
      );
    hull();
    // The pieces of the outside come later; ask until it stands.
    while (outside && !exteriors.root("keystone")) {
      await new Promise((done) => setTimeout(done, 50));
      hull();
    }
    // Its far version is measured in small steps, between the pictures.
    while (outside && !scene.getMeshByName("station-exterior:far")) {
      await new Promise((done) => setTimeout(done, 4));
      hull();
    }
    // The rock is made by a worker of its own.
    while (
      outside &&
      plan.rock &&
      !(
        scene.getMeshByName("station-exterior:rock") &&
        scene.getMeshByName("station-exterior:rock:far")
      )
    )
      await new Promise((done) => setTimeout(done, 100));
    hull();
    await moor(
      ships,
      outside,
      outside ? 0 : Math.min(0, station.decks.get(deck)!.elevationM),
    );
    // The roof of its hangar opens for it.
    hull();
    const builtMs = performance.now() - from;
    await armoury.ready();
    // People dress over a few drawn frames; small ones do for that.
    engine.setHardwareScalingLevel(16);
    await shops?.ready();
    // Those without a counter dress after them.
    if (small)
      for (let i = 0; i < 300; i++)
        await new Promise((done) => setTimeout(done, 20));
    engine.setHardwareScalingLevel(1);
    // Hidden parts compile when they are first shown, so only what is in the picture counts.
    for (
      let i = 0;
      i < 200 &&
      scene.meshes.some(
        (m) => m.isEnabled() && m.getTotalVertices() && !m.isReady(true),
      );
      i++
    )
      await new Promise((done) => setTimeout(done, 50));
    scene.render();
    const active = scene.getActiveMeshes();
    let triangles = 0;
    // Copies of one mesh are drawn together.
    const drawn = new Set<unknown>();
    for (let i = 0; i < active.length; i++) {
      const mesh = active.data[i]!;
      triangles += mesh.getTotalIndices() / 3;
      drawn.add(mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh);
    }
    return {
      loadedMs: Math.round(loadedMs),
      builtMs: Math.round(builtMs),
      draws: drawn.size,
      triangles,
      rooms: view.rooms.visible.size,
    };
  }
  let flown:
    | { id: string; node: TransformNode; half: number; frame: ShipFrame }
    | undefined;
  /**
   * How much of a ship the station hides (0 to 1), for each place and camera. The ship is drawn
   * alone and with the station before it, in plain colours; lights do not count.
   */
  async function cover(
    id: string,
    places: {
      x: number;
      y: number;
      heading: number;
      /** Turn of the deck camera (`cameraAlpha`); left out: straight from above, as at the helm. */
      alpha?: number;
      zoom?: number;
    }[],
    picture = false,
  ) {
    const doc = prefabById(id)!,
      gl = engine._gl as WebGL2RenderingContext,
      area = createShipArea();
    if (flown?.id !== id) {
      flown?.node.dispose();
      const node = new TransformNode("flown", scene);
      await createPrefabShipView(scene, doc, {
        catalog,
        view: "flight",
        parent: node,
      });
      await scene.whenReadyAsync();
      const { min, max } = node.getHierarchyBoundingVectors();
      flown = {
        id,
        node,
        half: Math.max(max.x - min.x, max.z - min.z) / 2,
        frame: {
          centerX: (min.x + max.x) / 2,
          centerY: -(min.z + max.z) / 2,
          halfExtent: 0,
          halfX: (max.x - min.x) / 2,
          halfY: (max.z - min.z) / 2,
        },
      };
    }
    const { node, half, frame } = flown,
      plain = (hex: string) => {
        const m = new StandardMaterial("cover", scene);
        m.disableLighting = true;
        m.emissiveColor = Color3.FromHexString(hex);
        m.backFaceCulling = false;
        return m;
      },
      own = plain("#ff00ff"),
      other = plain("#000000"),
      ofShip = new Set<AbstractMesh>(node.getChildMeshes());
    const count = () => {
      scene.render();
      const [w, h] = [engine.getRenderWidth(), engine.getRenderHeight()],
        px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let n = 0;
      for (let i = 0; i < px.length; i += 4)
        if (px[i]! > 127 && px[i + 2]! > 127 && px[i + 1]! < 100) n++;
      return n;
    };
    engine.stopRenderLoop();
    const drawn = scene.meshes.filter(
        (m) => m.isEnabled() && m.isVisible && m.getTotalVertices(),
      ),
      kept = drawn.map((m) => [m, m.material, m.layerMask] as const),
      { r, g, b } = scene.clearColor,
      out: number[] = [];
    if (!picture) {
      scene.clearColor.set(0, 0.5, 0, 1);
      for (const m of drawn) {
        const light =
          m.metadata?.role === "effect" ||
          !m.material ||
          (m.material.needAlphaBlendingForMesh(m) && !ofShip.has(m));
        if (light) m.layerMask = 0;
        else if (!(m instanceof InstancedMesh))
          m.material = ofShip.has(m) ? own : other;
      }
    }
    const masks = drawn.map((m) => m.layerMask);
    for (const { x, y, heading, alpha, zoom } of places) {
      node.position.set(x, 0, -y);
      node.rotation.y = heading;
      camera.alpha = alpha ?? Math.PI / 2;
      camera.beta = alpha === undefined ? 0.015 : RPG_BETA;
      camera.radius = (zoom ?? half * 1.25) / Math.tan(camera.fov / 2);
      camera.minZ = 0.5;
      camera.target.set(x, 0.8, -y);
      camera.getViewMatrix(true);
      opening?.update(
        undefined,
        camera.globalPosition,
        1,
        true,
        area(node, frame, 0.1875, openRoundShip(alpha === undefined)),
      );
      if (picture) {
        scene.render();
        break;
      }
      const seen = count();
      drawn.forEach((m) => ofShip.has(m) || (m.layerMask = 0));
      const all = count();
      drawn.forEach((m, i) => (m.layerMask = masks[i]!));
      out.push(all ? 1 - seen / all : 0);
    }
    for (const [m, material, mask] of kept) {
      if (!picture && !(m instanceof InstancedMesh)) m.material = material;
      m.layerMask = mask;
    }
    scene.clearColor.set(r, g, b, 1);
    own.dispose();
    other.dispose();
    return out;
  }
  const loop = () => scene.render();
  engine.runRenderLoop(loop);
  /** One picture of a film of what `look` shows: cranes and belts `dt` seconds further. */
  const film = (seconds: number, dt: number) => {
    engine.stopRenderLoop(loop);
    const { shown, crates } = reviewCranes(plan, seconds);
    cranes.update(shown, crates, dt);
    factory.update(lines, dt);
    scene.render();
    return engine.getRenderingCanvas()!.toDataURL("image/jpeg", 0.92);
  };
  Object.assign(window, {
    __kit: { look, film, cover, plan, scene, engine, glow },
    __kitReady: true,
  });
})();
addEventListener("resize", () => engine.resize());
