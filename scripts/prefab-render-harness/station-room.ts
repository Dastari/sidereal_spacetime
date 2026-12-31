/**
 * Rooms of a station as a player sees them: the game's own renderer (`createWorld`) with the
 * station in the place of the ship, so its black surround, fades, lamps, screens and people are
 * the real ones. No server: this page makes up what the server would say.
 *   station-kit.html?plan=outpost
 *   window.__kit.look({ x, y, deck, orbit, zoom, stand, aim })
 * With `aim: false` the camera stays where the game puts it, over the player.
 */
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { fitBerth, shipDockProfile } from "@sidereal/sim/station-docking";
import { isFederationFleet } from "../../packages/render/src/prefab-ship/federation-fleet-access";
import { createPrefabShipView } from "../../packages/render/src/prefab-ship/ship-view";
import {
  characterEquipmentFromInventory,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { STATION_AT_REST } from "@sidereal/content/station-panels";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { stationScreens } from "@sidereal/content/station-screens";
import { createWorld, type SceneState } from "@sidereal/render";
import type { StationDockingState } from "@sidereal/render/station-docking";
import { LINE_DESIGNS, lineRoom } from "@sidereal/sim/factory-line-designs";
import { stationPageScreens } from "@sidereal/sim/page-screens";
import { stationSections } from "@sidereal/sim/station-sections";
import {
  hostedStation,
  nameHomeStations,
  stationDeckId,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { doorsNearPeople } from "@sidereal/sim/station-walk";
import { createPageScreens } from "../../apps/client/src/page-screens";
import { createPanelPages } from "../../apps/client/src/panel-pages";
import { goodsOnShow } from "../../apps/client/src/station-shop-service";
import { stationBerthsNow } from "../../apps/client/src/station-berth-board";
import { stationPanelCameras } from "../../apps/client/src/station-screens";
import { stationSignKit } from "../../packages/canvas-ui/src/screens";
import { loadCanvasFonts } from "../../packages/canvas-ui/src/typography";
import { RPG_BETA } from "../../packages/render/src/camera";
import { lineRow } from "../station-ways-review/line-row";

interface Look {
  /** The point looked at. */
  x: number;
  y: number;
  deck?: number;
  /** Where the player stands, if it is not that point. */
  stand?: [number, number];
  /** False: the camera of the game, over the player, at the distance a station opens with. */
  aim?: boolean;
  /** Camera turn in degrees; 0 looks north, 90 looks west. */
  orbit?: number;
  /** Half the height of the view in metres. */
  zoom?: number;
  /** Rooms without power; the whole power section of each goes dark. */
  dark?: string[];
  /** What every battery holds, 0..1. */
  charge?: number;
  /** Machines that are switched off. */
  resting?: string[];
  /** Name what has the most triangles, and in how many meshes. */
  parts?: boolean;
  /** A ship on this pad, on the floor of `deck`: up in the bay or down in its hangar. */
  ship?: [prefab: string, berth: string];
  /** Give the picture back as well. */
  save?: boolean;
}

const params = new URLSearchParams(location.search),
  plan =
    { outpost: TUMBE_PLAN, nelcynda: NELCYNDA_PLAN, home: HOME_PAD_PLAN }[
      params.get("plan") ?? ""
    ] ?? KEYSTONE_PLAN,
  here = {
    stationId: "review",
    planId: plan.id,
    planRevision: plan.revision,
  },
  // A home says the name that its owner gave it.
  station =
    (nameHomeStations([
      {
        stationId: here.stationId,
        planId: "home-pad",
        name: params.get("name") ?? "Copper Yard",
      },
    ]),
    hostedStation(here)!),
  realWait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The page's own clock, so that a slow machine does not stretch a fade. */
let clock = 1000,
  wall = 1_800_000_000_000;
const waiting: FrameRequestCallback[] = [];
performance.now = () => clock;
Date.now = () => wall;
window.requestAnimationFrame = (run) => waiting.push(run);
function tick(ms: number) {
  clock += ms;
  wall += ms;
  for (const run of waiting.splice(0)) run(clock);
}

/** The screens of a deck in the room of the player, as the server would switch them on. */
const feedsNear = (deck: number, [x, y]: readonly [number, number]) =>
  stationScreens(plan.id)
    .filter(
      (s) =>
        s.deck === deck &&
        s.room === station.roomAt(deck, x, y)?.id &&
        Math.hypot(x - s.at[0], y - s.at[1]) <= s.seeM,
    )
    .flatMap((s) =>
      s.slots.map((slot, i) => ({
        ...{ screenId: s.id, slot: i, cameraId: slot.camera },
        ...{ drones: [], state: "live" as const },
      })),
    );

/** On a machine without a graphics card drawing is nearly all of the time. */
const NO_DRAWING = {
  drawElements() {},
  drawArrays() {},
  drawElementsInstanced() {},
  drawArraysInstanced() {},
};

async function main() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  /** The page loads with a small picture, for the sky light is drawn once while it does. */
  const size = (width: number, height: number) => {
      canvas.style.width = `${(canvas.width = width)}px`;
      canvas.style.height = `${(canvas.height = height)}px`;
      dispatchEvent(new Event("resize"));
    },
    pixel = new Uint8Array(4);
  let scene: Scene | undefined;
  size(160, 90);
  let waits = false;
  /** Until the card has drawn what it was given. */
  const drawn = async () => {
      if (scene?.getEngine().isWebGPU)
        await scene.getEngine().readPixels(0, 0, 1, 1);
      else if (scene)
        canvas.getContext("webgl2")!.readPixels(0, 0, 1, 1, 6408, 5121, pixel);
    },
    pump = setInterval(() => {
      if (waits) return;
      tick(16);
      // No faster than the pictures are drawn, or thousands of them wait in line.
      waits = true;
      void drawn().finally(() => (waits = false));
    }, 4),
    drawing = (on: boolean) => {
      // WebGPU cannot leave it out: it draws small ones instead.
      if (scene!.getEngine().isWebGPU)
        return scene!.getEngine().setHardwareScalingLevel(on ? 1 : 8);
      const gl = canvas.getContext("webgl2")!;
      if (!on) return void Object.assign(gl, NO_DRAWING);
      for (const name of Object.keys(NO_DRAWING))
        Reflect.deleteProperty(gl, name);
    };
  await loadCanvasFonts();
  let now: Look = { x: 0, y: 0 },
    counts: SceneInstrumentation | undefined,
    failed = "",
    world: Awaited<ReturnType<typeof createWorld>> | undefined;
  const berths = stationBerthsNow(here, [], () => undefined),
    panels = createPanelPages({
      station: () => station,
      here: () => station,
      places: () => stationPageScreens(station),
      berths: () => berths,
      cameras: (id) =>
        stationPanelCameras(
          station,
          feedsNear(now.deck ?? 2, now.stand ?? [now.x, now.y]),
          id,
        ),
      wirable: () => [],
      wire() {},
      choose() {},
      guide() {},
      change: () => pages.changed(),
    }),
    pages = createPageScreens({
      view: () => world,
      leave() {},
      goods: (shop) => goodsOnShow(undefined, shop),
      own: panels,
      reducedMotion: () => false,
    });
  // No ship is here: the pads are up and shut, the collars are in.
  const docks: StationDockingState = {
    ...{ revision: "review", stationId: here.stationId, plan, ships: [] },
    ...{ pose: { x: 0, y: 0, heading: 0 }, inside: true },
    factionId: params.get("faction") ?? plan.factionId,
    traffic: { taken: new Set(), closed: new Set() },
  };
  world = await createWorld(canvas, () => {}, {
    station: {
      ...{ id: here.stationId, planId: plan.id, planRevision: plan.revision },
      factionId: params.get("faction") ?? plan.factionId ?? "federation",
    },
    sharedWorld: { bodies: () => undefined, docks: () => docks },
    pageDrawing: pages.drawing,
    signKit: stationSignKit,
    onLoadError: (message) => (failed = message),
    onScene(made) {
      scene = made;
      counts = new SceneInstrumentation(made);
    },
    onFrameCamera(camera) {
      camera.alpha = Math.PI / 2 - ((now.orbit ?? 0) * Math.PI) / 180;
      if (now.aim === false) return;
      const floorM = station.decks.get(now.deck ?? 2)!.elevationM;
      camera.target.set(now.x, floorM + 0.8, -now.y);
      camera.beta = RPG_BETA;
      camera.radius = (now.zoom ?? 12) / Math.tan(camera.fov / 2);
    },
  });
  if (failed) throw Error(failed);
  const lines =
      params.get("lines") !== "0"
        ? LINE_DESIGNS.flatMap((design) => {
            const room = plan.rooms.find(
                ({ id }) => id === lineRoom(design.id),
              ),
              wing = plan.wings.find(({ id }) => id === room?.wing);
            if (!room || !wing) return [];
            const [x, y] = wingToStation(wing, design.origin),
              deckId = stationDeckId(here.stationId, room.deck);
            return lineRow(
              design,
              { instanceId: here.stationId, deckId, x, y },
              BigInt(wall) * 1000n,
              params,
            );
          })
        : [],
    clothes = ["chest", "legs", "boots", "gloves", "belt"].map((part) => {
      const definitionId = `crew-marine-${part}`;
      return {
        definitionId,
        equipmentSlot: inventoryDefinition(definitionId)?.equipSlot,
      };
    });
  const state = (): SceneState => {
    const { deck = 2, dark = [], charge = 1, resting = [] } = now,
      at = now.stand ?? ([now.x, now.y] as [number, number]),
      since = { sinceMicros: 0n };
    return {
      ...{ heading: 0, x: 0, y: 0, localX: at[0], localY: at[1] },
      ...{ interior: true, inspect: false, grid: false },
      constructionDeckId: stationDeckId(here.stationId, deck),
      constructionSupportElevation: station.decks.get(deck)!.elevationM,
      selfCharacterId: "me",
      crewAppearance: {
        ...{ bodyType: "male", weapon: "none" },
        equippedComponents: characterEquipmentFromInventory(clothes as never),
      },
      factoryLines: lines,
      pageScreens: {
        ...pages.state,
        broken: (window as unknown as { __kitBroken?: ReadonlySet<string> })
          .__kitBroken,
      },
      stationScreens: { feeds: feedsNear(deck, at) },
      screenPeople: [],
      stationState: STATION_AT_REST,
      stationBerths: berths,
      stationSupplies: [],
      watch: { conduct: {}, broken: [], watching: [], notices: [] },
      // What another page adds, such as marks.ts.
      ...(window as unknown as { __kitState?: Partial<SceneState> }).__kitState,
      stationWays: {
        ...{ visit: "review", deck, lifts: [], gates: [] },
        // They open for whoever comes near, and stay open here while that one stands.
        doors: [
          ...doorsNearPeople(station, [{ deck, x: at[0], y: at[1] }]),
        ].map((wayId) => ({
          ...{ wayId, open: true, fromOpen: 1, ...since },
          ...{ locked: false, refused: false },
        })),
        sections: [...(stationSections(plan)?.sections ?? [])].map(
          ([sectionId, { rooms }]) => {
            const out = dark.some((room) => rooms.includes(room));
            return {
              ...{ sectionId, motion: !out, ...since },
              level: out ? "emergency" : "mains",
            };
          },
        ),
        batteries: plan.fixtures.map(({ id }) => ({
          ...{ deviceId: id, stationId: here.stationId, charge, ...since },
          ...{ perSecond: 0, working: charge > 0 },
        })),
        machines: plan.fixtures.map(({ id }) => ({
          ...{ deviceId: id, stationId: here.stationId, load: 0.3 },
          running: !resting.includes(id),
        })),
      },
    } as SceneState;
  };
  const real = () => new Event("tick").timeStamp;
  let looks = 0,
    lastRoom: string | undefined,
    parked: TransformNode | undefined;
  /** Where the server would put it. */
  async function park(
    [id, berthId]: NonNullable<Look["ship"]>,
    floorM: number,
  ) {
    const doc = prefabById(id)!,
      fit = fitBerth(
        plan,
        berthId,
        shipDockProfile(
          prefabEvaModel(doc, defaultPrefabComponentCatalog()),
          doc.sizeClass,
        ),
      );
    if (!fit.ok) throw Error(`${id} does not fit ${berthId}`);
    const { x, y, heading } = fit.fit.pose;
    parked = new TransformNode("parked", scene!);
    parked.position.set(x, floorM, -y);
    parked.rotation.y = heading;
    await createPrefabShipView(scene!, doc, {
      catalog: defaultPrefabComponentCatalog(),
      view: "flight",
      parent: parked,
      accessResolver: isFederationFleet(doc)
        ? async (piece) =>
            new Uint8Array(
              await (
                await fetch(`/assets/wayfarer-access/r003/${piece.file}`)
              ).arrayBuffer(),
            )
        : undefined,
    });
  }
  async function look(next: Look) {
    const from = real(),
      engine = scene!.getEngine();
    const at = next.stand ?? ([next.x, next.y] as [number, number]),
      room = station.roomAt(next.deck ?? 2, ...at)?.id;
    now = next;
    parked?.dispose();
    parked = undefined;
    if (next.ship)
      await park(next.ship, station.decks.get(next.deck ?? 2)!.elevationM);
    // Files come, people dress and doors open without a picture. Those of another room need longer.
    drawing(false);
    const least = looks++ ? 60 : 120,
      leastMs = room === lastRoom ? 2000 : 6000;
    lastRoom = room;
    for (let i = 0; i < least || real() - from < leastMs; i++) {
      if (i % 6 === 0) world!.update(state());
      tick(50);
      if (engine.isWebGPU) await drawn();
      await realWait(8);
    }
    drawing(true);
    // Small ones for the pictures of the cameras, which take turns; then the picture itself.
    engine.setHardwareScalingLevel(8);
    for (let i = 0; i < 12; i++) {
      tick(100);
      if (engine.isWebGPU) await drawn();
      await realWait(8);
    }
    engine.setHardwareScalingLevel(1);
    const settledMs = real();
    for (let i = 0; i < 3; i++) {
      await realWait(8);
      tick(33);
    }
    const drawnMs = real(),
      // Taken by the page itself, right after a frame: the browser waits for its own clock.
      png = next.save ? canvas.toDataURL("image/png") : undefined,
      active = scene!.getActiveMeshes();
    let triangles = 0;
    const materials = new Set<unknown>(),
      parts = new Map<string, [number, number]>();
    for (let i = 0; i < active.length; i++) {
      const mesh = active.data[i]!,
        copies = (mesh as Partial<Mesh>).thinInstanceCount || 1,
        // A far version lies behind the near one in the same buffers.
        own =
          ((mesh.subMeshes ?? []).reduce((n, m) => n + m.indexCount, 0) / 3) *
          copies,
        name = `${mesh.name.replace(/[0-9a-f-]{12,}|\d+/g, "#")}|${mesh.material?.name ?? ""}`;
      triangles += own;
      materials.add(mesh.material);
      const [all, meshes] = parts.get(name) ?? [0, 0];
      parts.set(name, [all + own, meshes + 1]);
    }
    return {
      materials: materials.size,
      meshes: active.length,
      // What costs most, for `parts: true`.
      ...(next.parts && {
        // Name, triangles, meshes.
        parts: [...parts]
          .map(([name, [all, meshes]]) => [name, all, meshes] as const)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 80),
      }),
      png,
      ms: [settledMs - from, drawnMs - settledMs, real() - drawnMs].map(
        Math.round,
      ),
      draws: counts!.drawCallsCounter.current,
      triangles,
      room,
    };
  }
  clearInterval(pump);
  size(innerWidth, innerHeight);
  Object.assign(window, {
    __kit: {
      look,
      /** What is looked at now; a film moves it from picture to picture. */
      now: () => now,
      tick,
      refresh: () => world!.update(state()),
      scene,
      engine: scene!.getEngine(),
      world,
      station,
    },
    __kitReady: true,
  });
}
main().catch((error) => {
  console.error(error);
  Object.assign(window, { __kitError: String(error?.stack ?? error) });
});
